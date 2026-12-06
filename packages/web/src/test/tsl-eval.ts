// ---------------------------------------------------------------------------
// Runs a node graph of three r186's on the CPU, as the GPU would run it
//
// A shader built from TSL nodes is checked by its tests only if they run the
// graph itself, not a copy of its rule. This compiles a graph to a function
// of its inputs, in 32-bit floats as the GPU computes: every input, constant
// and uniform is rounded as it is read, and every sum, difference, product,
// quotient and function as it is made. It knows the kinds of node the hall's
// shaders are built of, read by their fields (three r186's): ConstNode's and
// UniformNode's value, AttributeNode's _attributeName, BufferAttributeNode's
// attribute, VarNode's and SubBuild's node, VaryingNode's name, ConvertNode's
// convertTo, SplitNode's components, JoinNode's nodes, OperatorNode's op,
// MathNode's method, ConditionalNode's three. A node whose value depends on
// the camera or the object (positionWorld, cameraPosition) is handed in by
// its id. Any other node, operator or method throws: a case cannot pass over
// a part of the graph it does not run. Uniforms are read as the graph runs,
// so a case can set them between runs.
// ---------------------------------------------------------------------------

/** A node's value as the evaluator holds it: a float, a bool, or a vector's components. */
export type TslValue = number | boolean | readonly number[];

/** What a fragment hands a graph: attributes and varyings by name, and the instance an instanced attribute is read at. */
export interface TslInputs {
  readonly attributes?: Readonly<Record<string, TslValue>>;
  readonly varyings?: Readonly<Record<string, TslValue>>;
  readonly instance?: number;
}

/** A node handed in by its id: its value for the fragment. */
export type TslSubstitute = (inputs: TslInputs) => TslValue;

/** Told every node's value as the graph runs (countOperations' way in). */
export type TslWatch = (node: object, value: TslValue) => void;

type Run = (inputs: TslInputs) => TslValue;

const f32 = Math.fround;

function rounded(value: TslValue): TslValue {
  if (typeof value === "boolean") return value;
  return typeof value === "number" ? f32(value) : value.map((v) => f32(v));
}

/** A constant's or uniform's value as numbers: a float, or a vector's or colour's components. */
function asValue(value: unknown): TslValue {
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "object" && value !== null) {
    const get = (key: string): number => Number(Reflect.get(value, key));
    if (Reflect.get(value, "isVector4") === true) return [get("x"), get("y"), get("z"), get("w")];
    if (Reflect.get(value, "isVector3") === true) return [get("x"), get("y"), get("z")];
    if (Reflect.get(value, "isVector2") === true) return [get("x"), get("y")];
    if (Reflect.get(value, "isColor") === true) return [get("r"), get("g"), get("b")];
  }
  throw new Error(`a value the evaluator does not know: ${String(value)}`);
}

function float(value: TslValue): number {
  if (typeof value !== "number") throw new Error(`a float expected, not ${JSON.stringify(value)}`);
  return value;
}

function truth(value: TslValue): boolean {
  if (typeof value !== "boolean") throw new Error(`a bool expected, not ${JSON.stringify(value)}`);
  return value;
}

function components(value: TslValue): readonly number[] {
  if (typeof value === "boolean") throw new Error("a bool where a vector was expected");
  return typeof value === "number" ? [value] : value;
}

/** Applies `f` component by component, a float meeting a vector as the vector's every component (as WGSL does). */
function each(f: (...xs: number[]) => number, ...values: TslValue[]): TslValue {
  if (values.every((v) => typeof v === "number")) return f32(f(...values.map((v) => float(v))));
  const parts = values.map((v) => components(v));
  const width = Math.max(...parts.map((part) => part.length));
  for (const part of parts) if (part.length !== 1 && part.length !== width) throw new Error("vectors of different widths");
  return Array.from({ length: width }, (_, i) => f32(f(...parts.map((part) => part[part.length === 1 ? 0 : i] ?? Number.NaN))));
}

function dot(a: TslValue, b: TslValue): number {
  const x = components(a);
  const y = components(b);
  if (x.length !== y.length) throw new Error("dot of vectors of different widths");
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum = f32(sum + f32((x[i] ?? 0) * (y[i] ?? 0)));
  return sum;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, f32(f32(x - edge0) / f32(edge1 - edge0))));
  return f32(f32(t * t) * f32(3 - f32(2 * t)));
}

const PICK: Readonly<Record<string, number>> = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3, s: 0, t: 1, p: 2, q: 3 };

const WIDTH: Readonly<Record<string, number>> = { float: 1, vec2: 2, vec3: 3, vec4: 4, color: 3 };

const LINKS = ["node", "aNode", "bNode", "cNode", "condNode", "ifNode", "elseNode"] as const;

/**
 * Compiles `root` to run on the CPU. `substitutes` hands in, by node id, the
 * nodes whose value the scene supplies (positionWorld, cameraPosition).
 */
export function compileTsl(root: unknown, substitutes: ReadonlyMap<number, TslSubstitute> = new Map(), watch: TslWatch | null = null): Run {
  // One compiled node per node (by id: three may hand the same node through different wrappers), and each run of the
  // graph computes each node once, however many nodes read it, as the shader does.
  const made = new Map<unknown, Run>();
  let pass = 0;
  const compile = (node: unknown): Run => {
    if (typeof node !== "object" || node === null) throw new Error(`not a node: ${String(node)}`);
    const id: unknown = Reflect.get(node, "id");
    const key = typeof id === "number" ? id : node;
    const known = made.get(key);
    if (known !== undefined) return known;
    const fresh = make(node);
    let at = -1;
    let value: TslValue = 0;
    const once: Run = (inputs) => {
      if (at !== pass) {
        value = fresh(inputs);
        at = pass;
        if (watch !== null) watch(node, value);
      }
      return value;
    };
    made.set(key, once);
    return once;
  };
  const make = (node: object): Run => {
    const field = (key: string): unknown => Reflect.get(node, key);
    const id = field("id");
    const handed = typeof id === "number" ? substitutes.get(id) : undefined;
    if (handed !== undefined) return (inputs) => rounded(handed(inputs));
    const type = field("type");
    switch (type) {
      case "VarNode":
      case "SubBuild":
        return compile(field("node"));
      case "VaryingNode": {
        const name = field("name");
        const inner = compile(field("node"));
        return (inputs) => {
          const supplied = typeof name === "string" ? inputs.varyings?.[name] : undefined;
          return supplied === undefined ? inner(inputs) : rounded(supplied);
        };
      }
      case "AttributeNode": {
        const name = field("_attributeName");
        return (inputs) => {
          const value = typeof name === "string" ? inputs.attributes?.[name] : undefined;
          if (value === undefined) throw new Error(`attribute ${String(name)} not handed in`);
          return rounded(value);
        };
      }
      case "BufferAttributeNode": {
        const attribute = field("attribute");
        if (typeof attribute !== "object" || attribute === null) throw new Error("a buffer attribute node without its attribute");
        const array: unknown = Reflect.get(attribute, "array");
        const size = Number(Reflect.get(attribute, "itemSize"));
        if (!(array instanceof Float32Array)) throw new Error("a buffer attribute the evaluator does not know");
        return (inputs) => {
          const at = (inputs.instance ?? 0) * size;
          const out = Array.from(array.subarray(at, at + size));
          return out.length === 1 ? (out[0] ?? Number.NaN) : out;
        };
      }
      case "ConstNode": {
        const value = rounded(asValue(field("value")));
        return () => value;
      }
      case "UniformNode":
        return () => rounded(asValue(field("value")));
      case "ConvertNode": {
        const to = field("convertTo");
        const inner = compile(field("node"));
        const width = typeof to === "string" ? WIDTH[to] : undefined;
        if (width === undefined) throw new Error(`a conversion the evaluator does not know: ${String(to)}`);
        return (inputs) => {
          const value = inner(inputs);
          const parts = components(value);
          if (parts.length === width) return value;
          if (parts.length === 1) return width === 1 ? (parts[0] ?? Number.NaN) : Array.from({ length: width }, () => parts[0] ?? Number.NaN);
          throw new Error(`a ${String(parts.length)}-wide value converted to ${String(to)}`);
        };
      }
      case "SplitNode": {
        const inner = compile(field("node"));
        const picked = field("components");
        if (typeof picked !== "string") throw new Error("a SplitNode without components");
        const picks = Array.from(picked, (letter) => {
          const index = PICK[letter];
          if (index === undefined) throw new Error(`a swizzle the evaluator does not know: ${picked}`);
          return index;
        });
        return (inputs) => {
          const value = inner(inputs);
          if (typeof value === "number" && picks.every((k) => k === 0)) return picks.length === 1 ? value : picks.map(() => value);
          if (typeof value !== "object") throw new Error(`a swizzle of ${String(value)}`);
          const out = picks.map((k) => value[k] ?? Number.NaN);
          return out.length === 1 ? (out[0] ?? Number.NaN) : out;
        };
      }
      case "JoinNode": {
        const nodes = field("nodes");
        if (!Array.isArray(nodes)) throw new Error("a JoinNode without nodes");
        const parts = nodes.map((part: unknown) => compile(part));
        return (inputs) => parts.flatMap((part) => [...components(part(inputs))]);
      }
      case "OperatorNode": {
        const op = field("op");
        const a = compile(field("aNode"));
        const b = compile(field("bNode"));
        switch (op) {
          case "+": return (inputs) => each((x, y) => x + y, a(inputs), b(inputs));
          case "-": return (inputs) => each((x, y) => x - y, a(inputs), b(inputs));
          case "*": return (inputs) => each((x, y) => x * y, a(inputs), b(inputs));
          case "/": return (inputs) => each((x, y) => x / y, a(inputs), b(inputs));
          case "<": return (inputs) => float(a(inputs)) < float(b(inputs));
          case ">": return (inputs) => float(a(inputs)) > float(b(inputs));
          case "<=": return (inputs) => float(a(inputs)) <= float(b(inputs));
          case ">=": return (inputs) => float(a(inputs)) >= float(b(inputs));
          case "||": return (inputs) => truth(a(inputs)) || truth(b(inputs));
          case "&&": return (inputs) => truth(a(inputs)) && truth(b(inputs));
          default: throw new Error(`an operator the evaluator does not know: ${String(op)}`);
        }
      }
      case "MathNode": {
        const method = field("method");
        const parts = ["aNode", "bNode", "cNode"].map((key) => field(key)).filter((part) => part !== null && part !== undefined).map((part) => compile(part));
        const arg = (k: number, inputs: TslInputs): TslValue => {
          const part = parts[k];
          if (part === undefined) throw new Error(`${String(method)} without its argument ${String(k + 1)}`);
          return part(inputs);
        };
        const arity: Readonly<Record<string, number>> = {
          normalize: 1, length: 1, negate: 1, abs: 1, sqrt: 1, exp: 1, oneMinus: 1,
          dot: 2, reflect: 2, min: 2, max: 2, pow: 2, clamp: 3, mix: 3, smoothstep: 3,
        };
        const wanted = typeof method === "string" ? arity[method] : undefined;
        if (wanted === undefined) throw new Error(`a math node the evaluator does not know: ${String(method)}`);
        if (parts.length !== wanted) throw new Error(`${String(method)} with ${String(parts.length)} arguments`);
        switch (method) {
          case "normalize": return (inputs) => {
            const v = arg(0, inputs);
            const length = f32(Math.sqrt(dot(v, v)));
            return each((x) => x / length, v);
          };
          case "length": return (inputs) => {
            const v = arg(0, inputs);
            return f32(Math.sqrt(dot(v, v)));
          };
          case "dot": return (inputs) => dot(arg(0, inputs), arg(1, inputs));
          case "reflect": return (inputs) => {
            const incident = arg(0, inputs);
            const normal = arg(1, inputs);
            const twice = f32(2 * dot(normal, incident));
            return each((i, n) => i - f32(twice * n), incident, normal);
          };
          case "negate": return (inputs) => each((x) => -x, arg(0, inputs));
          case "abs": return (inputs) => each(Math.abs, arg(0, inputs));
          case "sqrt": return (inputs) => each(Math.sqrt, arg(0, inputs));
          case "exp": return (inputs) => each(Math.exp, arg(0, inputs));
          case "oneMinus": return (inputs) => each((x) => 1 - x, arg(0, inputs));
          case "min": return (inputs) => each(Math.min, arg(0, inputs), arg(1, inputs));
          case "max": return (inputs) => each(Math.max, arg(0, inputs), arg(1, inputs));
          case "pow": return (inputs) => each((x, y) => x ** y, arg(0, inputs), arg(1, inputs));
          case "clamp": return (inputs) => each((x, low, high) => Math.min(high, Math.max(low, x)), arg(0, inputs), arg(1, inputs), arg(2, inputs));
          case "mix": return (inputs) => each((x, y, t) => f32(x * f32(1 - t)) + f32(y * t), arg(0, inputs), arg(1, inputs), arg(2, inputs));
          default: return (inputs) => each(smoothstep, arg(0, inputs), arg(1, inputs), arg(2, inputs));
        }
      }
      case "ConditionalNode": {
        const condition = compile(field("condNode"));
        const whenTrue = compile(field("ifNode"));
        const whenFalse = compile(field("elseNode"));
        return (inputs) => (truth(condition(inputs)) ? whenTrue(inputs) : whenFalse(inputs));
      }
      default:
        throw new Error(`a node the evaluator does not know: ${String(type)}`);
    }
  };
  const top = compile(root);
  return (inputs) => {
    pass += 1;
    return top(inputs);
  };
}

/** Whether `root`'s graph reaches `target` (by node id), through the links compileTsl follows. */
export function reaches(root: unknown, target: object): boolean {
  const targetId: unknown = Reflect.get(target, "id");
  const seen = new Set<object>();
  const visit = (node: unknown): boolean => {
    if (typeof node !== "object" || node === null || seen.has(node)) return false;
    if (Reflect.get(node, "id") === targetId) return true;
    seen.add(node);
    for (const key of LINKS) if (visit(Reflect.get(node, key))) return true;
    const nodes: unknown = Reflect.get(node, "nodes");
    return Array.isArray(nodes) && nodes.some((part: unknown) => visit(part));
  };
  return visit(root);
}

/**
 * The scalar arithmetic `root`'s graph does for one fragment, by kind of
 * operation: each distinct operator, math and select node counted once (the
 * generated shader computes a shared node once), once for each component it
 * works on (a vec3 sum is three; a vec3 dot product five, a normalization
 * nine, a reflection twelve, a smoothstep eight a component). Swizzles,
 * joins, constants and uniforms count nothing. The graph is run once with
 * `inputs` to learn the widths. An estimate of the GPU's work: a compiler
 * fuses some multiplies and adds, and a transcendental costs more than one.
 */
export function countOperations(root: unknown, substitutes: ReadonlyMap<number, TslSubstitute>, inputs: TslInputs): ReadonlyMap<string, number> {
  const nodes = new Map<unknown, { readonly node: object; readonly width: number }>();
  compileTsl(root, substitutes, (node, value) => {
    nodes.set(Reflect.get(node, "id"), { node, width: typeof value === "object" ? value.length : 1 });
  })(inputs);
  const widthOf = (node: unknown): number => (typeof node === "object" && node !== null ? nodes.get(Reflect.get(node, "id"))?.width ?? 1 : 1);
  const counts = new Map<string, number>();
  for (const { node, width } of nodes.values()) {
    const type: unknown = Reflect.get(node, "type");
    const kind = type === "OperatorNode" ? String(Reflect.get(node, "op")) : type === "MathNode" ? String(Reflect.get(node, "method")) : type === "ConditionalNode" ? "select" : null;
    if (kind === null) continue;
    const inner = widthOf(Reflect.get(node, "aNode"));
    const cost = kind === "dot" ? 2 * inner - 1
      : kind === "length" ? 2 * inner
        : kind === "normalize" ? 3 * inner
          : kind === "reflect" ? 4 * inner
            : kind === "smoothstep" ? 8 * width
              : kind === "mix" ? 3 * width
                : kind === "clamp" ? 2 * width
                  : width;
    counts.set(kind, (counts.get(kind) ?? 0) + cost);
  }
  return counts;
}
