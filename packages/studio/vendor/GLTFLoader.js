/** Three.js r186 GLTFLoader, SkeletonUtils and BufferGeometryUtils. Three.js Authors. MIT. See LICENSE. Bundled with esbuild. */
// three/examples/jsm/loaders/GLTFLoader.js
import {
  AnimationClip as AnimationClip2,
  Bone,
  Box3,
  BufferAttribute as BufferAttribute2,
  BufferGeometry as BufferGeometry2,
  ClampToEdgeWrapping,
  Color,
  ColorManagement,
  DirectionalLight,
  DoubleSide,
  FileLoader,
  FrontSide,
  Group,
  ImageBitmapLoader,
  InstancedMesh,
  InterleavedBuffer as InterleavedBuffer2,
  InterleavedBufferAttribute as InterleavedBufferAttribute2,
  Interpolant,
  InterpolateDiscrete,
  InterpolateLinear,
  Line,
  LineBasicMaterial,
  LineLoop,
  LineSegments,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearMipmapNearestFilter,
  LinearSRGBColorSpace,
  Loader,
  LoaderUtils,
  Material,
  MathUtils,
  Matrix4 as Matrix42,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  NearestFilter,
  NearestMipmapLinearFilter,
  NearestMipmapNearestFilter,
  NumberKeyframeTrack,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  PointLight,
  Points,
  PointsMaterial,
  PropertyBinding,
  Quaternion as Quaternion2,
  QuaternionKeyframeTrack as QuaternionKeyframeTrack2,
  RepeatWrapping,
  Skeleton,
  SkinnedMesh,
  Sphere,
  SpotLight,
  Texture,
  TextureLoader,
  TriangleFanDrawMode as TriangleFanDrawMode2,
  TriangleStripDrawMode as TriangleStripDrawMode2,
  Vector2,
  Vector3 as Vector33,
  VectorKeyframeTrack as VectorKeyframeTrack2,
  SRGBColorSpace,
  InstancedBufferAttribute as InstancedBufferAttribute2
} from "./three.module.js";

// three/examples/jsm/utils/BufferGeometryUtils.js
import {
  BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  TriangleFanDrawMode,
  TriangleStripDrawMode,
  TrianglesDrawMode,
  Vector3
} from "./three.module.js";
function toTrianglesDrawMode(geometry, drawMode) {
  if (drawMode === TrianglesDrawMode)
    return console.warn("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Geometry already defined as triangles."), geometry;
  if (drawMode === TriangleFanDrawMode || drawMode === TriangleStripDrawMode) {
    let index = geometry.getIndex();
    if (index === null) {
      let indices = [], position = geometry.getAttribute("position");
      if (position !== void 0) {
        for (let i = 0; i < position.count; i++)
          indices.push(i);
        geometry.setIndex(indices), index = geometry.getIndex();
      } else
        return console.error("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Undefined position attribute. Processing not possible."), geometry;
    }
    let numberOfTriangles = index.count - 2, newIndices = [];
    if (drawMode === TriangleFanDrawMode)
      for (let i = 1; i <= numberOfTriangles; i++)
        newIndices.push(index.getX(0)), newIndices.push(index.getX(i)), newIndices.push(index.getX(i + 1));
    else
      for (let i = 0; i < numberOfTriangles; i++)
        i % 2 === 0 ? (newIndices.push(index.getX(i)), newIndices.push(index.getX(i + 1)), newIndices.push(index.getX(i + 2))) : (newIndices.push(index.getX(i + 2)), newIndices.push(index.getX(i + 1)), newIndices.push(index.getX(i)));
    return newIndices.length / 3 !== numberOfTriangles && console.error("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Unable to generate correct amount of triangles."), geometry.setIndex(newIndices), geometry.clearGroups(), geometry;
  } else
    return console.error("THREE.BufferGeometryUtils.toTrianglesDrawMode(): Unknown draw mode:", drawMode), geometry;
}

// three/examples/jsm/utils/SkeletonUtils.js
import {
  AnimationClip,
  AnimationMixer,
  Matrix4,
  Quaternion,
  QuaternionKeyframeTrack,
  SkeletonHelper,
  Vector3 as Vector32,
  VectorKeyframeTrack
} from "./three.module.js";
function clone(source) {
  let sourceLookup = /* @__PURE__ */ new Map(), cloneLookup = /* @__PURE__ */ new Map(), clone2 = source.clone();
  return parallelTraverse(source, clone2, function(sourceNode, clonedNode) {
    sourceLookup.set(clonedNode, sourceNode), cloneLookup.set(sourceNode, clonedNode);
  }), clone2.traverse(function(node) {
    if (!node.isSkinnedMesh) return;
    let clonedMesh = node, sourceMesh = sourceLookup.get(node), sourceBones = sourceMesh.skeleton.bones;
    clonedMesh.skeleton = sourceMesh.skeleton.clone(), clonedMesh.bindMatrix.copy(sourceMesh.bindMatrix), clonedMesh.skeleton.bones = sourceBones.map(function(bone) {
      return cloneLookup.get(bone);
    }), clonedMesh.bind(clonedMesh.skeleton, clonedMesh.bindMatrix);
  }), clone2;
}
function parallelTraverse(a, b, callback) {
  callback(a, b);
  for (let i = 0; i < a.children.length; i++)
    parallelTraverse(a.children[i], b.children[i], callback);
}

// three/examples/jsm/loaders/GLTFLoader.js
var GLTFLoader = class extends Loader {
  /**
   * Constructs a new glTF loader.
   *
   * @param {LoadingManager} [manager] - The loading manager.
   */
  constructor(manager) {
    super(manager), this.dracoLoader = null, this.ktx2Loader = null, this.meshoptDecoder = null, this.pluginCallbacks = [], this.register(function(parser) {
      return new GLTFMaterialsClearcoatExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsDispersionExtension(parser);
    }), this.register(function(parser) {
      return new GLTFTextureBasisUExtension(parser);
    }), this.register(function(parser) {
      return new GLTFTextureWebPExtension(parser);
    }), this.register(function(parser) {
      return new GLTFTextureAVIFExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsSheenExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsTransmissionExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsVolumeExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsIorExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsEmissiveStrengthExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsSpecularExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsIridescenceExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsAnisotropyExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMaterialsBumpExtension(parser);
    }), this.register(function(parser) {
      return new GLTFLightsExtension(parser);
    }), this.register(function(parser) {
      return new GLTFMeshoptCompression(parser, EXTENSIONS.EXT_MESHOPT_COMPRESSION);
    }), this.register(function(parser) {
      return new GLTFMeshoptCompression(parser, EXTENSIONS.KHR_MESHOPT_COMPRESSION);
    }), this.register(function(parser) {
      return new GLTFMeshGpuInstancing(parser);
    });
  }
  /**
   * Starts loading from the given URL and passes the loaded glTF asset
   * to the `onLoad()` callback.
   *
   * @param {string} url - The path/URL of the file to be loaded. This can also be a data URI.
   * @param {function(GLTFLoader~LoadObject)} onLoad - Executed when the loading process has been finished.
   * @param {onProgressCallback} onProgress - Executed while the loading is in progress.
   * @param {onErrorCallback} onError - Executed when errors occur.
   */
  load(url, onLoad, onProgress, onError) {
    let scope = this, resourcePath;
    if (this.resourcePath !== "")
      resourcePath = this.resourcePath;
    else if (this.path !== "") {
      let relativeUrl = LoaderUtils.extractUrlBase(url);
      resourcePath = LoaderUtils.resolveURL(relativeUrl, this.path);
    } else
      resourcePath = LoaderUtils.extractUrlBase(url);
    this.manager.itemStart(url);
    let _onError = function(e) {
      onError ? onError(e) : console.error(e), scope.manager.itemError(url), scope.manager.itemEnd(url);
    }, loader = new FileLoader(this.manager);
    loader.setPath(this.path), loader.setResponseType("arraybuffer"), loader.setRequestHeader(this.requestHeader), loader.setWithCredentials(this.withCredentials), loader.load(url, function(data) {
      try {
        scope.parse(data, resourcePath, function(gltf) {
          onLoad(gltf), scope.manager.itemEnd(url);
        }, _onError);
      } catch (e) {
        _onError(e);
      }
    }, onProgress, _onError);
  }
  /**
   * Sets the given Draco loader to this loader. Required for decoding assets
   * compressed with the `KHR_draco_mesh_compression` extension.
   *
   * @param {DRACOLoader} dracoLoader - The Draco loader to set.
   * @return {GLTFLoader} A reference to this loader.
   */
  setDRACOLoader(dracoLoader) {
    return this.dracoLoader = dracoLoader, this;
  }
  /**
   * Sets the given KTX2 loader to this loader. Required for loading KTX2
   * compressed textures.
   *
   * @param {KTX2Loader} ktx2Loader - The KTX2 loader to set.
   * @return {GLTFLoader} A reference to this loader.
   */
  setKTX2Loader(ktx2Loader) {
    return this.ktx2Loader = ktx2Loader, this;
  }
  /**
   * Sets the given meshopt decoder. Required for decoding assets
   * compressed with the `EXT_meshopt_compression` extension.
   *
   * @param {Object} meshoptDecoder - The meshopt decoder to set.
   * @return {GLTFLoader} A reference to this loader.
   */
  setMeshoptDecoder(meshoptDecoder) {
    return this.meshoptDecoder = meshoptDecoder, this;
  }
  /**
   * Registers a plugin callback. This API is internally used to implement the various
   * glTF extensions but can also used by third-party code to add additional logic
   * to the loader.
   *
   * @param {function(parser:GLTFParser)} callback - The callback function to register.
   * @return {GLTFLoader} A reference to this loader.
   */
  register(callback) {
    return this.pluginCallbacks.indexOf(callback) === -1 && this.pluginCallbacks.push(callback), this;
  }
  /**
   * Unregisters a plugin callback.
   *
   * @param {Function} callback - The callback function to unregister.
   * @return {GLTFLoader} A reference to this loader.
   */
  unregister(callback) {
    return this.pluginCallbacks.indexOf(callback) !== -1 && this.pluginCallbacks.splice(this.pluginCallbacks.indexOf(callback), 1), this;
  }
  /**
   * Parses the given glTF data and returns the resulting group.
   *
   * @param {string|ArrayBuffer} data - The raw glTF data.
   * @param {string} path - The URL base path.
   * @param {function(GLTFLoader~LoadObject)} onLoad - Executed when the loading process has been finished.
   * @param {onErrorCallback} onError - Executed when errors occur.
   */
  parse(data, path, onLoad, onError) {
    let json, extensions = {}, plugins = {}, textDecoder = new TextDecoder();
    if (typeof data == "string")
      json = JSON.parse(data);
    else if (data instanceof ArrayBuffer)
      if (textDecoder.decode(new Uint8Array(data, 0, 4)) === BINARY_EXTENSION_HEADER_MAGIC) {
        try {
          extensions[EXTENSIONS.KHR_BINARY_GLTF] = new GLTFBinaryExtension(data);
        } catch (error) {
          onError && onError(error);
          return;
        }
        json = JSON.parse(extensions[EXTENSIONS.KHR_BINARY_GLTF].content);
      } else
        json = JSON.parse(textDecoder.decode(data));
    else
      json = data;
    if (json.asset === void 0 || json.asset.version[0] < 2) {
      onError && onError(new Error("THREE.GLTFLoader: Unsupported asset. glTF versions >=2.0 are supported."));
      return;
    }
    let parser = new GLTFParser(json, {
      path: path || this.resourcePath || "",
      crossOrigin: this.crossOrigin,
      requestHeader: this.requestHeader,
      manager: this.manager,
      ktx2Loader: this.ktx2Loader,
      meshoptDecoder: this.meshoptDecoder
    });
    parser.fileLoader.setRequestHeader(this.requestHeader);
    for (let i = 0; i < this.pluginCallbacks.length; i++) {
      let plugin = this.pluginCallbacks[i](parser);
      plugin.name || console.error("THREE.GLTFLoader: Invalid plugin found: missing name"), plugins[plugin.name] = plugin, extensions[plugin.name] = !0;
    }
    if (json.extensionsUsed)
      for (let i = 0; i < json.extensionsUsed.length; ++i) {
        let extensionName = json.extensionsUsed[i], extensionsRequired = json.extensionsRequired || [];
        switch (extensionName) {
          case EXTENSIONS.KHR_MATERIALS_UNLIT:
            extensions[extensionName] = new GLTFMaterialsUnlitExtension();
            break;
          case EXTENSIONS.KHR_DRACO_MESH_COMPRESSION:
            extensions[extensionName] = new GLTFDracoMeshCompressionExtension(json, this.dracoLoader);
            break;
          case EXTENSIONS.KHR_TEXTURE_TRANSFORM:
            extensions[extensionName] = new GLTFTextureTransformExtension();
            break;
          case EXTENSIONS.KHR_MESH_QUANTIZATION:
            extensions[extensionName] = new GLTFMeshQuantizationExtension();
            break;
          default:
            extensionsRequired.indexOf(extensionName) >= 0 && plugins[extensionName] === void 0 && console.warn('THREE.GLTFLoader: Unknown extension "' + extensionName + '".');
        }
      }
    parser.setExtensions(extensions), parser.setPlugins(plugins), parser.parse(onLoad, onError);
  }
  /**
   * Async version of {@link GLTFLoader#parse}.
   *
   * @async
   * @param {string|ArrayBuffer} data - The raw glTF data.
   * @param {string} path - The URL base path.
   * @return {Promise<GLTFLoader~LoadObject>} A Promise that resolves with the loaded glTF when the parsing has been finished.
   */
  parseAsync(data, path) {
    let scope = this;
    return new Promise(function(resolve, reject) {
      scope.parse(data, path, resolve, reject);
    });
  }
};
function GLTFRegistry() {
  let objects = {};
  return {
    get: function(key) {
      return objects[key];
    },
    add: function(key, object) {
      objects[key] = object;
    },
    remove: function(key) {
      delete objects[key];
    },
    removeAll: function() {
      objects = {};
    }
  };
}
function getMaterialExtension(parser, materialIndex, extensionName) {
  let materialDef = parser.json.materials[materialIndex];
  return materialDef.extensions && materialDef.extensions[extensionName] ? materialDef.extensions[extensionName] : null;
}
var EXTENSIONS = {
  KHR_BINARY_GLTF: "KHR_binary_glTF",
  KHR_DRACO_MESH_COMPRESSION: "KHR_draco_mesh_compression",
  KHR_LIGHTS_PUNCTUAL: "KHR_lights_punctual",
  KHR_MATERIALS_CLEARCOAT: "KHR_materials_clearcoat",
  KHR_MATERIALS_DISPERSION: "KHR_materials_dispersion",
  KHR_MATERIALS_IOR: "KHR_materials_ior",
  KHR_MATERIALS_SHEEN: "KHR_materials_sheen",
  KHR_MATERIALS_SPECULAR: "KHR_materials_specular",
  KHR_MATERIALS_TRANSMISSION: "KHR_materials_transmission",
  KHR_MATERIALS_IRIDESCENCE: "KHR_materials_iridescence",
  KHR_MATERIALS_ANISOTROPY: "KHR_materials_anisotropy",
  KHR_MATERIALS_UNLIT: "KHR_materials_unlit",
  KHR_MATERIALS_VOLUME: "KHR_materials_volume",
  KHR_TEXTURE_BASISU: "KHR_texture_basisu",
  KHR_TEXTURE_TRANSFORM: "KHR_texture_transform",
  KHR_MESH_QUANTIZATION: "KHR_mesh_quantization",
  KHR_MATERIALS_EMISSIVE_STRENGTH: "KHR_materials_emissive_strength",
  EXT_MATERIALS_BUMP: "EXT_materials_bump",
  EXT_TEXTURE_WEBP: "EXT_texture_webp",
  EXT_TEXTURE_AVIF: "EXT_texture_avif",
  EXT_MESHOPT_COMPRESSION: "EXT_meshopt_compression",
  KHR_MESHOPT_COMPRESSION: "KHR_meshopt_compression",
  EXT_MESH_GPU_INSTANCING: "EXT_mesh_gpu_instancing"
}, GLTFLightsExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_LIGHTS_PUNCTUAL, this.cache = { refs: {}, uses: {} };
  }
  _markDefs() {
    let parser = this.parser, nodeDefs = this.parser.json.nodes || [];
    for (let nodeIndex = 0, nodeLength = nodeDefs.length; nodeIndex < nodeLength; nodeIndex++) {
      let nodeDef = nodeDefs[nodeIndex];
      nodeDef.extensions && nodeDef.extensions[this.name] && nodeDef.extensions[this.name].light !== void 0 && parser._addNodeRef(this.cache, nodeDef.extensions[this.name].light);
    }
  }
  _loadLight(lightIndex) {
    let parser = this.parser, cacheKey = "light:" + lightIndex, dependency = parser.cache.get(cacheKey);
    if (dependency) return dependency;
    let json = parser.json, lightDef = ((json.extensions && json.extensions[this.name] || {}).lights || [])[lightIndex], lightNode, color = new Color(16777215);
    lightDef.color !== void 0 && color.setRGB(lightDef.color[0], lightDef.color[1], lightDef.color[2], LinearSRGBColorSpace);
    let range = lightDef.range !== void 0 ? lightDef.range : 0;
    switch (lightDef.type) {
      case "directional":
        lightNode = new DirectionalLight(color), lightNode.target.position.set(0, 0, -1), lightNode.add(lightNode.target);
        break;
      case "point":
        lightNode = new PointLight(color), lightNode.distance = range;
        break;
      case "spot":
        lightNode = new SpotLight(color), lightNode.distance = range, lightDef.spot = lightDef.spot || {}, lightDef.spot.innerConeAngle = lightDef.spot.innerConeAngle !== void 0 ? lightDef.spot.innerConeAngle : 0, lightDef.spot.outerConeAngle = lightDef.spot.outerConeAngle !== void 0 ? lightDef.spot.outerConeAngle : Math.PI / 4, lightNode.angle = lightDef.spot.outerConeAngle, lightNode.penumbra = 1 - lightDef.spot.innerConeAngle / lightDef.spot.outerConeAngle, lightNode.target.position.set(0, 0, -1), lightNode.add(lightNode.target);
        break;
      default:
        throw new Error("THREE.GLTFLoader: Unexpected light type: " + lightDef.type);
    }
    return lightNode.position.set(0, 0, 0), assignExtrasToUserData(lightNode, lightDef), lightDef.intensity !== void 0 && (lightNode.intensity = lightDef.intensity), lightNode.name = parser.createUniqueName(lightDef.name || "light_" + lightIndex), dependency = Promise.resolve(lightNode), parser.cache.add(cacheKey, dependency), dependency;
  }
  getDependency(type, index) {
    if (type === "light")
      return this._loadLight(index);
  }
  createNodeAttachment(nodeIndex) {
    let self2 = this, parser = this.parser, nodeDef = parser.json.nodes[nodeIndex], lightIndex = (nodeDef.extensions && nodeDef.extensions[this.name] || {}).light;
    return lightIndex === void 0 ? null : this._loadLight(lightIndex).then(function(light) {
      return parser._getNodeRef(self2.cache, lightIndex, light);
    });
  }
}, GLTFMaterialsUnlitExtension = class {
  constructor() {
    this.name = EXTENSIONS.KHR_MATERIALS_UNLIT;
  }
  getMaterialType() {
    return MeshBasicMaterial;
  }
  extendParams(materialParams, materialDef, parser) {
    let pending = [];
    materialParams.color = new Color(1, 1, 1), materialParams.opacity = 1;
    let metallicRoughness = materialDef.pbrMetallicRoughness;
    if (metallicRoughness) {
      if (Array.isArray(metallicRoughness.baseColorFactor)) {
        let array = metallicRoughness.baseColorFactor;
        materialParams.color.setRGB(array[0], array[1], array[2], LinearSRGBColorSpace), materialParams.opacity = array[3];
      }
      metallicRoughness.baseColorTexture !== void 0 && pending.push(parser.assignTexture(materialParams, "map", metallicRoughness.baseColorTexture, SRGBColorSpace));
    }
    return Promise.all(pending);
  }
}, GLTFMaterialsEmissiveStrengthExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_EMISSIVE_STRENGTH;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    return extension === null || extension.emissiveStrength !== void 0 && (materialParams.emissiveIntensity = extension.emissiveStrength), Promise.resolve();
  }
}, GLTFMaterialsClearcoatExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_CLEARCOAT;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    if (extension === null) return Promise.resolve();
    let pending = [];
    if (extension.clearcoatFactor !== void 0 && (materialParams.clearcoat = extension.clearcoatFactor), extension.clearcoatTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "clearcoatMap", extension.clearcoatTexture)), extension.clearcoatRoughnessFactor !== void 0 && (materialParams.clearcoatRoughness = extension.clearcoatRoughnessFactor), extension.clearcoatRoughnessTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "clearcoatRoughnessMap", extension.clearcoatRoughnessTexture)), extension.clearcoatNormalTexture !== void 0 && (pending.push(this.parser.assignTexture(materialParams, "clearcoatNormalMap", extension.clearcoatNormalTexture)), extension.clearcoatNormalTexture.scale !== void 0)) {
      let scale = extension.clearcoatNormalTexture.scale;
      materialParams.clearcoatNormalScale = new Vector2(scale, scale);
    }
    return Promise.all(pending);
  }
}, GLTFMaterialsDispersionExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_DISPERSION;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    return extension === null || (materialParams.dispersion = extension.dispersion !== void 0 ? extension.dispersion : 0), Promise.resolve();
  }
}, GLTFMaterialsIridescenceExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_IRIDESCENCE;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    if (extension === null) return Promise.resolve();
    let pending = [];
    return extension.iridescenceFactor !== void 0 && (materialParams.iridescence = extension.iridescenceFactor), extension.iridescenceTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "iridescenceMap", extension.iridescenceTexture)), extension.iridescenceIor !== void 0 && (materialParams.iridescenceIOR = extension.iridescenceIor), materialParams.iridescenceThicknessRange === void 0 && (materialParams.iridescenceThicknessRange = [100, 400]), extension.iridescenceThicknessMinimum !== void 0 && (materialParams.iridescenceThicknessRange[0] = extension.iridescenceThicknessMinimum), extension.iridescenceThicknessMaximum !== void 0 && (materialParams.iridescenceThicknessRange[1] = extension.iridescenceThicknessMaximum), extension.iridescenceThicknessTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "iridescenceThicknessMap", extension.iridescenceThicknessTexture)), Promise.all(pending);
  }
}, GLTFMaterialsSheenExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_SHEEN;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    if (extension === null) return Promise.resolve();
    let pending = [];
    if (materialParams.sheenColor = new Color(0, 0, 0), materialParams.sheenRoughness = 0, materialParams.sheen = 1, extension.sheenColorFactor !== void 0) {
      let colorFactor = extension.sheenColorFactor;
      materialParams.sheenColor.setRGB(colorFactor[0], colorFactor[1], colorFactor[2], LinearSRGBColorSpace);
    }
    return extension.sheenRoughnessFactor !== void 0 && (materialParams.sheenRoughness = extension.sheenRoughnessFactor), extension.sheenColorTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "sheenColorMap", extension.sheenColorTexture, SRGBColorSpace)), extension.sheenRoughnessTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "sheenRoughnessMap", extension.sheenRoughnessTexture)), Promise.all(pending);
  }
}, GLTFMaterialsTransmissionExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_TRANSMISSION;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    if (extension === null) return Promise.resolve();
    let pending = [];
    return extension.transmissionFactor !== void 0 && (materialParams.transmission = extension.transmissionFactor), extension.transmissionTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "transmissionMap", extension.transmissionTexture)), Promise.all(pending);
  }
}, GLTFMaterialsVolumeExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_VOLUME;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    if (extension === null) return Promise.resolve();
    let pending = [];
    materialParams.thickness = extension.thicknessFactor !== void 0 ? extension.thicknessFactor : 0, extension.thicknessTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "thicknessMap", extension.thicknessTexture)), materialParams.attenuationDistance = extension.attenuationDistance || 1 / 0;
    let colorArray = extension.attenuationColor || [1, 1, 1];
    return materialParams.attenuationColor = new Color().setRGB(colorArray[0], colorArray[1], colorArray[2], LinearSRGBColorSpace), Promise.all(pending);
  }
}, GLTFMaterialsIorExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_IOR;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    return extension === null || (materialParams.ior = extension.ior !== void 0 ? extension.ior : 1.5, materialParams.ior === 0 && (materialParams.ior = 1e3)), Promise.resolve();
  }
}, GLTFMaterialsSpecularExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_SPECULAR;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    if (extension === null) return Promise.resolve();
    let pending = [];
    materialParams.specularIntensity = extension.specularFactor !== void 0 ? extension.specularFactor : 1, extension.specularTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "specularIntensityMap", extension.specularTexture));
    let colorArray = extension.specularColorFactor || [1, 1, 1];
    return materialParams.specularColor = new Color().setRGB(colorArray[0], colorArray[1], colorArray[2], LinearSRGBColorSpace), extension.specularColorTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "specularColorMap", extension.specularColorTexture, SRGBColorSpace)), Promise.all(pending);
  }
}, GLTFMaterialsBumpExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.EXT_MATERIALS_BUMP;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    if (extension === null) return Promise.resolve();
    let pending = [];
    return materialParams.bumpScale = extension.bumpFactor !== void 0 ? extension.bumpFactor : 1, extension.bumpTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "bumpMap", extension.bumpTexture)), Promise.all(pending);
  }
}, GLTFMaterialsAnisotropyExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_MATERIALS_ANISOTROPY;
  }
  getMaterialType(materialIndex) {
    return getMaterialExtension(this.parser, materialIndex, this.name) !== null ? MeshPhysicalMaterial : null;
  }
  extendMaterialParams(materialIndex, materialParams) {
    let extension = getMaterialExtension(this.parser, materialIndex, this.name);
    if (extension === null) return Promise.resolve();
    let pending = [];
    return extension.anisotropyStrength !== void 0 && (materialParams.anisotropy = extension.anisotropyStrength), extension.anisotropyRotation !== void 0 && (materialParams.anisotropyRotation = extension.anisotropyRotation), extension.anisotropyTexture !== void 0 && pending.push(this.parser.assignTexture(materialParams, "anisotropyMap", extension.anisotropyTexture)), Promise.all(pending);
  }
}, GLTFTextureBasisUExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.KHR_TEXTURE_BASISU;
  }
  loadTexture(textureIndex) {
    let parser = this.parser, json = parser.json, textureDef = json.textures[textureIndex];
    if (!textureDef.extensions || !textureDef.extensions[this.name])
      return null;
    let extension = textureDef.extensions[this.name], loader = parser.options.ktx2Loader;
    if (!loader) {
      if (json.extensionsRequired && json.extensionsRequired.indexOf(this.name) >= 0)
        throw new Error("THREE.GLTFLoader: setKTX2Loader must be called before loading KTX2 textures");
      return null;
    }
    return parser.loadTextureImage(textureIndex, extension.source, loader);
  }
}, GLTFTextureWebPExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.EXT_TEXTURE_WEBP;
  }
  loadTexture(textureIndex) {
    let name = this.name, parser = this.parser, json = parser.json, textureDef = json.textures[textureIndex];
    if (!textureDef.extensions || !textureDef.extensions[name])
      return null;
    let extension = textureDef.extensions[name], source = json.images[extension.source], loader = parser.textureLoader;
    if (source.uri) {
      let handler = parser.options.manager.getHandler(source.uri);
      handler !== null && (loader = handler);
    }
    return parser.loadTextureImage(textureIndex, extension.source, loader);
  }
}, GLTFTextureAVIFExtension = class {
  constructor(parser) {
    this.parser = parser, this.name = EXTENSIONS.EXT_TEXTURE_AVIF;
  }
  loadTexture(textureIndex) {
    let name = this.name, parser = this.parser, json = parser.json, textureDef = json.textures[textureIndex];
    if (!textureDef.extensions || !textureDef.extensions[name])
      return null;
    let extension = textureDef.extensions[name], source = json.images[extension.source], loader = parser.textureLoader;
    if (source.uri) {
      let handler = parser.options.manager.getHandler(source.uri);
      handler !== null && (loader = handler);
    }
    return parser.loadTextureImage(textureIndex, extension.source, loader);
  }
}, GLTFMeshoptCompression = class {
  constructor(parser, name) {
    this.name = name, this.parser = parser;
  }
  loadBufferView(index) {
    let json = this.parser.json, bufferView = json.bufferViews[index];
    if (bufferView.extensions && bufferView.extensions[this.name]) {
      let extensionDef = bufferView.extensions[this.name], buffer = this.parser.getDependency("buffer", extensionDef.buffer), decoder = this.parser.options.meshoptDecoder;
      if (!decoder || !decoder.supported) {
        if (json.extensionsRequired && json.extensionsRequired.indexOf(this.name) >= 0)
          throw new Error("THREE.GLTFLoader: setMeshoptDecoder must be called before loading compressed files");
        return null;
      }
      return buffer.then(function(res) {
        let byteOffset = extensionDef.byteOffset || 0, byteLength = extensionDef.byteLength || 0, count = extensionDef.count, stride = extensionDef.byteStride, source = new Uint8Array(res, byteOffset, byteLength);
        return decoder.decodeGltfBufferAsync ? decoder.decodeGltfBufferAsync(count, stride, source, extensionDef.mode, extensionDef.filter).then(function(res2) {
          return res2.buffer;
        }) : decoder.ready.then(function() {
          let result = new ArrayBuffer(count * stride);
          return decoder.decodeGltfBuffer(new Uint8Array(result), count, stride, source, extensionDef.mode, extensionDef.filter), result;
        });
      });
    } else
      return null;
  }
}, GLTFMeshGpuInstancing = class {
  constructor(parser) {
    this.name = EXTENSIONS.EXT_MESH_GPU_INSTANCING, this.parser = parser;
  }
  createNodeMesh(nodeIndex) {
    let json = this.parser.json, nodeDef = json.nodes[nodeIndex];
    if (!nodeDef.extensions || !nodeDef.extensions[this.name] || nodeDef.mesh === void 0)
      return null;
    let meshDef = json.meshes[nodeDef.mesh];
    for (let primitive of meshDef.primitives)
      if (primitive.mode !== WEBGL_CONSTANTS.TRIANGLES && primitive.mode !== WEBGL_CONSTANTS.TRIANGLE_STRIP && primitive.mode !== WEBGL_CONSTANTS.TRIANGLE_FAN && primitive.mode !== void 0)
        return null;
    let attributesDef = nodeDef.extensions[this.name].attributes, pending = [], attributes = {};
    for (let key in attributesDef)
      pending.push(this.parser.getDependency("accessor", attributesDef[key]).then((accessor) => (attributes[key] = accessor, attributes[key])));
    return pending.length < 1 ? null : (pending.push(this.parser.createNodeMesh(nodeIndex)), Promise.all(pending).then((results) => {
      let nodeObject = results.pop(), meshes = nodeObject.isGroup ? nodeObject.children : [nodeObject], count = results[0].count, instancedMeshes = [];
      for (let mesh of meshes) {
        let m = new Matrix42(), p = new Vector33(), q = new Quaternion2(), s = new Vector33(1, 1, 1), instancedMesh = new InstancedMesh(mesh.geometry, mesh.material, count);
        for (let i = 0; i < count; i++)
          attributes.TRANSLATION && p.fromBufferAttribute(attributes.TRANSLATION, i), attributes.ROTATION && q.fromBufferAttribute(attributes.ROTATION, i), attributes.SCALE && s.fromBufferAttribute(attributes.SCALE, i), instancedMesh.setMatrixAt(i, m.compose(p, q, s));
        let instanceGeometry = null;
        for (let attributeName in attributes)
          if (attributeName === "_COLOR_0") {
            let attr = attributes[attributeName];
            instancedMesh.instanceColor = new InstancedBufferAttribute2(attr.array, attr.itemSize, attr.normalized);
          } else if (attributeName !== "TRANSLATION" && attributeName !== "ROTATION" && attributeName !== "SCALE") {
            if (instanceGeometry === null) {
              let source = instancedMesh.geometry;
              instanceGeometry = new BufferGeometry2(), instanceGeometry.name = source.name;
              for (let name in source.attributes) instanceGeometry.setAttribute(name, source.attributes[name]);
              for (let name in source.morphAttributes) instanceGeometry.morphAttributes[name] = source.morphAttributes[name];
              source.index !== null && instanceGeometry.setIndex(source.index), instanceGeometry.morphTargetsRelative = source.morphTargetsRelative;
              for (let group of source.groups) instanceGeometry.addGroup(group.start, group.count, group.materialIndex);
              source.boundingBox !== null && (instanceGeometry.boundingBox = source.boundingBox.clone()), source.boundingSphere !== null && (instanceGeometry.boundingSphere = source.boundingSphere.clone()), instanceGeometry.drawRange.start = source.drawRange.start, instanceGeometry.drawRange.count = source.drawRange.count, instanceGeometry.userData = Object.assign({}, source.userData), instancedMesh.geometry = instanceGeometry;
            }
            let attr = attributes[attributeName];
            instanceGeometry.setAttribute(attributeName, new InstancedBufferAttribute2(attr.array, attr.itemSize, attr.normalized));
          }
        Object3D.prototype.copy.call(instancedMesh, mesh), this.parser.assignFinalMaterial(instancedMesh), instancedMeshes.push(instancedMesh);
      }
      return nodeObject.isGroup ? (nodeObject.clear(), nodeObject.add(...instancedMeshes), nodeObject) : instancedMeshes[0];
    }));
  }
}, BINARY_EXTENSION_HEADER_MAGIC = "glTF", BINARY_EXTENSION_HEADER_LENGTH = 12, BINARY_EXTENSION_CHUNK_TYPES = { JSON: 1313821514, BIN: 5130562 }, GLTFBinaryExtension = class {
  constructor(data) {
    this.name = EXTENSIONS.KHR_BINARY_GLTF, this.content = null, this.body = null;
    let headerView = new DataView(data, 0, BINARY_EXTENSION_HEADER_LENGTH), textDecoder = new TextDecoder();
    if (this.header = {
      magic: textDecoder.decode(new Uint8Array(data.slice(0, 4))),
      version: headerView.getUint32(4, !0),
      length: headerView.getUint32(8, !0)
    }, this.header.magic !== BINARY_EXTENSION_HEADER_MAGIC)
      throw new Error("THREE.GLTFLoader: Unsupported glTF-Binary header.");
    if (this.header.version < 2)
      throw new Error("THREE.GLTFLoader: Legacy binary file detected.");
    let chunkContentsLength = this.header.length - BINARY_EXTENSION_HEADER_LENGTH, chunkView = new DataView(data, BINARY_EXTENSION_HEADER_LENGTH), chunkIndex = 0;
    for (; chunkIndex < chunkContentsLength; ) {
      let chunkLength = chunkView.getUint32(chunkIndex, !0);
      chunkIndex += 4;
      let chunkType = chunkView.getUint32(chunkIndex, !0);
      if (chunkIndex += 4, chunkType === BINARY_EXTENSION_CHUNK_TYPES.JSON) {
        let contentArray = new Uint8Array(data, BINARY_EXTENSION_HEADER_LENGTH + chunkIndex, chunkLength);
        this.content = textDecoder.decode(contentArray);
      } else if (chunkType === BINARY_EXTENSION_CHUNK_TYPES.BIN) {
        let byteOffset = BINARY_EXTENSION_HEADER_LENGTH + chunkIndex;
        this.body = data.slice(byteOffset, byteOffset + chunkLength);
      }
      chunkIndex += chunkLength;
    }
    if (this.content === null)
      throw new Error("THREE.GLTFLoader: JSON content not found.");
  }
}, GLTFDracoMeshCompressionExtension = class {
  constructor(json, dracoLoader) {
    if (!dracoLoader)
      throw new Error("THREE.GLTFLoader: No DRACOLoader instance provided.");
    this.name = EXTENSIONS.KHR_DRACO_MESH_COMPRESSION, this.json = json, this.dracoLoader = dracoLoader, this.dracoLoader.preload();
  }
  decodePrimitive(primitive, parser) {
    let json = this.json, dracoLoader = this.dracoLoader, bufferViewIndex = primitive.extensions[this.name].bufferView, gltfAttributeMap = primitive.extensions[this.name].attributes, threeAttributeMap = {}, attributeNormalizedMap = {}, attributeTypeMap = {};
    for (let attributeName in gltfAttributeMap) {
      let threeAttributeName = ATTRIBUTES[attributeName] || attributeName.toLowerCase();
      threeAttributeMap[threeAttributeName] = gltfAttributeMap[attributeName];
    }
    for (let attributeName in primitive.attributes) {
      let threeAttributeName = ATTRIBUTES[attributeName] || attributeName.toLowerCase();
      if (gltfAttributeMap[attributeName] !== void 0) {
        let accessorDef = json.accessors[primitive.attributes[attributeName]], componentType = WEBGL_COMPONENT_TYPES[accessorDef.componentType];
        attributeTypeMap[threeAttributeName] = componentType.name, attributeNormalizedMap[threeAttributeName] = accessorDef.normalized === !0;
      }
    }
    return parser.getDependency("bufferView", bufferViewIndex).then(function(bufferView) {
      return new Promise(function(resolve, reject) {
        dracoLoader.decodeDracoFile(bufferView, function(geometry) {
          for (let attributeName in geometry.attributes) {
            let attribute = geometry.attributes[attributeName], normalized = attributeNormalizedMap[attributeName];
            normalized !== void 0 && (attribute.normalized = normalized);
          }
          resolve(geometry);
        }, threeAttributeMap, attributeTypeMap, LinearSRGBColorSpace, reject);
      });
    });
  }
}, GLTFTextureTransformExtension = class {
  constructor() {
    this.name = EXTENSIONS.KHR_TEXTURE_TRANSFORM;
  }
  extendTexture(texture, transform) {
    if ((transform.texCoord === void 0 || transform.texCoord === texture.channel) && transform.offset === void 0 && transform.rotation === void 0 && transform.scale === void 0)
      return texture;
    if (texture = texture.clone(), transform.texCoord !== void 0 && (texture.channel = transform.texCoord), transform.offset !== void 0 && texture.offset.fromArray(transform.offset), transform.rotation !== void 0 && (texture.rotation = transform.rotation), transform.scale !== void 0 && texture.repeat.fromArray(transform.scale), transform.rotation !== void 0) {
      let c = Math.cos(texture.rotation), s = Math.sin(texture.rotation);
      texture.matrix.set(
        texture.repeat.x * c,
        texture.repeat.y * s,
        texture.offset.x,
        -texture.repeat.x * s,
        texture.repeat.y * c,
        texture.offset.y,
        0,
        0,
        1
      ), texture.matrixAutoUpdate = !1;
    }
    return texture.needsUpdate = !0, texture;
  }
}, GLTFMeshQuantizationExtension = class {
  constructor() {
    this.name = EXTENSIONS.KHR_MESH_QUANTIZATION;
  }
}, GLTFCubicSplineInterpolant = class extends Interpolant {
  constructor(parameterPositions, sampleValues, sampleSize, resultBuffer) {
    super(parameterPositions, sampleValues, sampleSize, resultBuffer);
  }
  copySampleValue_(index) {
    let result = this.resultBuffer, values = this.sampleValues, valueSize = this.valueSize, offset = index * valueSize * 3 + valueSize;
    for (let i = 0; i !== valueSize; i++)
      result[i] = values[offset + i];
    return result;
  }
  interpolate_(i1, t0, t, t1) {
    let result = this.resultBuffer, values = this.sampleValues, stride = this.valueSize, stride2 = stride * 2, stride3 = stride * 3, td = t1 - t0, p = (t - t0) / td, pp = p * p, ppp = pp * p, offset1 = i1 * stride3, offset0 = offset1 - stride3, s2 = -2 * ppp + 3 * pp, s3 = ppp - pp, s0 = 1 - s2, s1 = s3 - pp + p;
    for (let i = 0; i !== stride; i++) {
      let p0 = values[offset0 + i + stride], m0 = values[offset0 + i + stride2] * td, p1 = values[offset1 + i + stride], m1 = values[offset1 + i] * td;
      result[i] = s0 * p0 + s1 * m0 + s2 * p1 + s3 * m1;
    }
    return result;
  }
}, _quaternion = new Quaternion2(), GLTFCubicSplineQuaternionInterpolant = class extends GLTFCubicSplineInterpolant {
  interpolate_(i1, t0, t, t1) {
    let result = super.interpolate_(i1, t0, t, t1);
    return _quaternion.fromArray(result).normalize().toArray(result), result;
  }
}, WEBGL_CONSTANTS = {
  FLOAT: 5126,
  //FLOAT_MAT2: 35674,
  FLOAT_MAT3: 35675,
  FLOAT_MAT4: 35676,
  FLOAT_VEC2: 35664,
  FLOAT_VEC3: 35665,
  FLOAT_VEC4: 35666,
  LINEAR: 9729,
  REPEAT: 10497,
  SAMPLER_2D: 35678,
  POINTS: 0,
  LINES: 1,
  LINE_LOOP: 2,
  LINE_STRIP: 3,
  TRIANGLES: 4,
  TRIANGLE_STRIP: 5,
  TRIANGLE_FAN: 6,
  UNSIGNED_BYTE: 5121,
  UNSIGNED_SHORT: 5123
}, WEBGL_COMPONENT_TYPES = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array
}, WEBGL_FILTERS = {
  9728: NearestFilter,
  9729: LinearFilter,
  9984: NearestMipmapNearestFilter,
  9985: LinearMipmapNearestFilter,
  9986: NearestMipmapLinearFilter,
  9987: LinearMipmapLinearFilter
}, WEBGL_WRAPPINGS = {
  33071: ClampToEdgeWrapping,
  33648: MirroredRepeatWrapping,
  10497: RepeatWrapping
}, WEBGL_TYPE_SIZES = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16
}, ATTRIBUTES = {
  POSITION: "position",
  NORMAL: "normal",
  TANGENT: "tangent",
  TEXCOORD_0: "uv",
  TEXCOORD_1: "uv1",
  TEXCOORD_2: "uv2",
  TEXCOORD_3: "uv3",
  COLOR_0: "color",
  WEIGHTS_0: "skinWeight",
  JOINTS_0: "skinIndex"
}, PATH_PROPERTIES = {
  scale: "scale",
  translation: "position",
  rotation: "quaternion",
  weights: "morphTargetInfluences"
}, INTERPOLATION = {
  CUBICSPLINE: void 0,
  // We use a custom interpolant (GLTFCubicSplineInterpolation) for CUBICSPLINE tracks. Each
  // keyframe track will be initialized with a default interpolation type, then modified.
  LINEAR: InterpolateLinear,
  STEP: InterpolateDiscrete
}, ALPHA_MODES = {
  OPAQUE: "OPAQUE",
  MASK: "MASK",
  BLEND: "BLEND"
};
function createDefaultMaterial(cache) {
  return cache.DefaultMaterial === void 0 && (cache.DefaultMaterial = new MeshStandardMaterial({
    color: 16777215,
    emissive: 0,
    metalness: 1,
    roughness: 1,
    transparent: !1,
    depthTest: !0,
    side: FrontSide
  })), cache.DefaultMaterial;
}
function addUnknownExtensionsToUserData(knownExtensions, object, objectDef) {
  for (let name in objectDef.extensions)
    knownExtensions[name] === void 0 && (object.userData.gltfExtensions = object.userData.gltfExtensions || {}, object.userData.gltfExtensions[name] = objectDef.extensions[name]);
}
function assignExtrasToUserData(object, gltfDef) {
  gltfDef.extras !== void 0 && (typeof gltfDef.extras == "object" ? Object.assign(object.userData, gltfDef.extras) : console.warn("THREE.GLTFLoader: Ignoring primitive type .extras, " + gltfDef.extras));
}
function addMorphTargets(geometry, targets, parser) {
  let hasMorphPosition = !1, hasMorphNormal = !1, hasMorphColor = !1;
  for (let i = 0, il = targets.length; i < il; i++) {
    let target = targets[i];
    if (target.POSITION !== void 0 && (hasMorphPosition = !0), target.NORMAL !== void 0 && (hasMorphNormal = !0), target.COLOR_0 !== void 0 && (hasMorphColor = !0), hasMorphPosition && hasMorphNormal && hasMorphColor) break;
  }
  if (!hasMorphPosition && !hasMorphNormal && !hasMorphColor) return Promise.resolve(geometry);
  let pendingPositionAccessors = [], pendingNormalAccessors = [], pendingColorAccessors = [];
  for (let i = 0, il = targets.length; i < il; i++) {
    let target = targets[i];
    if (hasMorphPosition) {
      let pendingAccessor = target.POSITION !== void 0 ? parser.getDependency("accessor", target.POSITION) : geometry.attributes.position;
      pendingPositionAccessors.push(pendingAccessor);
    }
    if (hasMorphNormal) {
      let pendingAccessor = target.NORMAL !== void 0 ? parser.getDependency("accessor", target.NORMAL) : geometry.attributes.normal;
      pendingNormalAccessors.push(pendingAccessor);
    }
    if (hasMorphColor) {
      let pendingAccessor = target.COLOR_0 !== void 0 ? parser.getDependency("accessor", target.COLOR_0) : geometry.attributes.color;
      pendingColorAccessors.push(pendingAccessor);
    }
  }
  return Promise.all([
    Promise.all(pendingPositionAccessors),
    Promise.all(pendingNormalAccessors),
    Promise.all(pendingColorAccessors)
  ]).then(function(accessors) {
    let morphPositions = accessors[0], morphNormals = accessors[1], morphColors = accessors[2];
    return hasMorphPosition && (geometry.morphAttributes.position = morphPositions), hasMorphNormal && (geometry.morphAttributes.normal = morphNormals), hasMorphColor && (geometry.morphAttributes.color = morphColors), geometry.morphTargetsRelative = !0, geometry;
  });
}
function updateMorphTargets(mesh, meshDef) {
  if (mesh.updateMorphTargets(), meshDef.weights !== void 0)
    for (let i = 0, il = meshDef.weights.length; i < il; i++)
      mesh.morphTargetInfluences[i] = meshDef.weights[i];
  if (meshDef.extras && Array.isArray(meshDef.extras.targetNames)) {
    let targetNames = meshDef.extras.targetNames;
    if (mesh.morphTargetInfluences.length === targetNames.length) {
      mesh.morphTargetDictionary = {};
      for (let i = 0, il = targetNames.length; i < il; i++)
        mesh.morphTargetDictionary[targetNames[i]] = i;
    } else
      console.warn("THREE.GLTFLoader: Invalid extras.targetNames length. Ignoring names.");
  }
}
function createPrimitiveKey(primitiveDef) {
  let geometryKey, dracoExtension = primitiveDef.extensions && primitiveDef.extensions[EXTENSIONS.KHR_DRACO_MESH_COMPRESSION];
  if (dracoExtension ? geometryKey = "draco:" + dracoExtension.bufferView + ":" + dracoExtension.indices + ":" + createAttributesKey(dracoExtension.attributes) : geometryKey = primitiveDef.indices + ":" + createAttributesKey(primitiveDef.attributes) + ":" + primitiveDef.mode, primitiveDef.targets !== void 0)
    for (let i = 0, il = primitiveDef.targets.length; i < il; i++)
      geometryKey += ":" + createAttributesKey(primitiveDef.targets[i]);
  return geometryKey;
}
function createAttributesKey(attributes) {
  let attributesKey = "", keys = Object.keys(attributes).sort();
  for (let i = 0, il = keys.length; i < il; i++)
    attributesKey += keys[i] + ":" + attributes[keys[i]] + ";";
  return attributesKey;
}
function getNormalizedComponentScale(constructor) {
  switch (constructor) {
    case Int8Array:
      return 1 / 127;
    case Uint8Array:
      return 1 / 255;
    case Int16Array:
      return 1 / 32767;
    case Uint16Array:
      return 1 / 65535;
    default:
      throw new Error("THREE.GLTFLoader: Unsupported normalized accessor component type.");
  }
}
function getImageURIMimeType(uri) {
  return uri.search(/\.jpe?g($|\?)/i) > 0 || uri.search(/^data\:image\/jpeg/) === 0 ? "image/jpeg" : uri.search(/\.webp($|\?)/i) > 0 || uri.search(/^data\:image\/webp/) === 0 ? "image/webp" : uri.search(/\.ktx2($|\?)/i) > 0 || uri.search(/^data\:image\/ktx2/) === 0 ? "image/ktx2" : "image/png";
}
var _identityMatrix = new Matrix42(), GLTFParser = class {
  constructor(json = {}, options = {}) {
    this.json = json, this.extensions = {}, this.plugins = {}, this.options = options, this.cache = new GLTFRegistry(), this.associations = /* @__PURE__ */ new Map(), this.primitiveCache = {}, this.nodeCache = {}, this.meshCache = { refs: {}, uses: {} }, this.cameraCache = { refs: {}, uses: {} }, this.lightCache = { refs: {}, uses: {} }, this.sourceCache = {}, this.textureCache = {}, this.nodeNamesUsed = {};
    let isSafari = !1, safariVersion = -1, isFirefox = !1, firefoxVersion = -1;
    if (typeof navigator < "u" && typeof navigator.userAgent < "u") {
      let userAgent = navigator.userAgent;
      isSafari = /^((?!chrome|android).)*safari/i.test(userAgent) === !0;
      let safariMatch = userAgent.match(/Version\/(\d+)/);
      safariVersion = isSafari && safariMatch ? parseInt(safariMatch[1], 10) : -1, isFirefox = userAgent.indexOf("Firefox") > -1, firefoxVersion = isFirefox ? userAgent.match(/Firefox\/([0-9]+)\./)[1] : -1;
    }
    typeof createImageBitmap > "u" || isSafari && safariVersion < 17 || isFirefox && firefoxVersion < 98 ? this.textureLoader = new TextureLoader(this.options.manager) : this.textureLoader = new ImageBitmapLoader(this.options.manager), this.textureLoader.setCrossOrigin(this.options.crossOrigin), this.textureLoader.setRequestHeader(this.options.requestHeader), this.fileLoader = new FileLoader(this.options.manager), this.fileLoader.setResponseType("arraybuffer"), this.options.crossOrigin === "use-credentials" && this.fileLoader.setWithCredentials(!0);
  }
  setExtensions(extensions) {
    this.extensions = extensions;
  }
  setPlugins(plugins) {
    this.plugins = plugins;
  }
  parse(onLoad, onError) {
    let parser = this, json = this.json, extensions = this.extensions;
    this.cache.removeAll(), this.nodeCache = {}, this._invokeAll(function(ext) {
      return ext._markDefs && ext._markDefs();
    }), Promise.all(this._invokeAll(function(ext) {
      return ext.beforeRoot && ext.beforeRoot();
    })).then(function() {
      return Promise.all([
        parser.getDependencies("scene"),
        parser.getDependencies("animation"),
        parser.getDependencies("camera")
      ]);
    }).then(function(dependencies) {
      let result = {
        scene: dependencies[0][json.scene || 0],
        scenes: dependencies[0],
        animations: dependencies[1],
        cameras: dependencies[2],
        asset: json.asset,
        parser,
        userData: {}
      };
      return addUnknownExtensionsToUserData(extensions, result, json), assignExtrasToUserData(result, json), Promise.all(parser._invokeAll(function(ext) {
        return ext.afterRoot && ext.afterRoot(result);
      })).then(function() {
        for (let scene of result.scenes)
          scene.updateMatrixWorld();
        onLoad(result);
      });
    }).catch(onError);
  }
  /**
   * Marks the special nodes/meshes in json for efficient parse.
   *
   * @private
   */
  _markDefs() {
    let nodeDefs = this.json.nodes || [], skinDefs = this.json.skins || [], meshDefs = this.json.meshes || [];
    for (let skinIndex = 0, skinLength = skinDefs.length; skinIndex < skinLength; skinIndex++) {
      let joints = skinDefs[skinIndex].joints;
      for (let i = 0, il = joints.length; i < il; i++)
        nodeDefs[joints[i]].isBone = !0;
    }
    for (let nodeIndex = 0, nodeLength = nodeDefs.length; nodeIndex < nodeLength; nodeIndex++) {
      let nodeDef = nodeDefs[nodeIndex];
      nodeDef.mesh !== void 0 && (this._addNodeRef(this.meshCache, nodeDef.mesh), nodeDef.skin !== void 0 && (meshDefs[nodeDef.mesh].isSkinnedMesh = !0)), nodeDef.camera !== void 0 && this._addNodeRef(this.cameraCache, nodeDef.camera);
    }
  }
  /**
   * Counts references to shared node / Object3D resources. These resources
   * can be reused, or "instantiated", at multiple nodes in the scene
   * hierarchy. Mesh, Camera, and Light instances are instantiated and must
   * be marked. Non-scenegraph resources (like Materials, Geometries, and
   * Textures) can be reused directly and are not marked here.
   *
   * Example: CesiumMilkTruck sample model reuses "Wheel" meshes.
   *
   * @private
   * @param {Object} cache
   * @param {Object3D} index
   */
  _addNodeRef(cache, index) {
    index !== void 0 && (cache.refs[index] === void 0 && (cache.refs[index] = cache.uses[index] = 0), cache.refs[index]++);
  }
  /**
   * Returns a reference to a shared resource, cloning it if necessary.
   *
   * @private
   * @param {Object} cache
   * @param {number} index
   * @param {Object} object
   * @return {Object}
   */
  _getNodeRef(cache, index, object) {
    if (cache.refs[index] <= 1) return object;
    let ref = object.clone(), updateMappings = (original, clone2) => {
      let mappings = this.associations.get(original);
      mappings != null && this.associations.set(clone2, mappings);
      for (let [i, child] of original.children.entries())
        updateMappings(child, clone2.children[i]);
    };
    return updateMappings(object, ref), ref.name += "_instance_" + cache.uses[index]++, ref;
  }
  _invokeOne(func) {
    let extensions = Object.values(this.plugins);
    extensions.push(this);
    for (let i = 0; i < extensions.length; i++) {
      let result = func(extensions[i]);
      if (result) return result;
    }
    return null;
  }
  _invokeAll(func) {
    let extensions = Object.values(this.plugins);
    extensions.unshift(this);
    let pending = [];
    for (let i = 0; i < extensions.length; i++) {
      let result = func(extensions[i]);
      result && pending.push(result);
    }
    return pending;
  }
  /**
   * Requests the specified dependency asynchronously, with caching.
   *
   * @private
   * @param {string} type
   * @param {number} index
   * @return {Promise<Object3D|Material|Texture|AnimationClip|ArrayBuffer|Object>}
   */
  getDependency(type, index) {
    let cacheKey = type + ":" + index, dependency = this.cache.get(cacheKey);
    if (!dependency) {
      switch (type) {
        case "scene":
          dependency = this.loadScene(index);
          break;
        case "node":
          dependency = this._invokeOne(function(ext) {
            return ext.loadNode && ext.loadNode(index);
          });
          break;
        case "mesh":
          dependency = this._invokeOne(function(ext) {
            return ext.loadMesh && ext.loadMesh(index);
          });
          break;
        case "accessor":
          dependency = this.loadAccessor(index);
          break;
        case "bufferView":
          dependency = this._invokeOne(function(ext) {
            return ext.loadBufferView && ext.loadBufferView(index);
          });
          break;
        case "buffer":
          dependency = this.loadBuffer(index);
          break;
        case "material":
          dependency = this._invokeOne(function(ext) {
            return ext.loadMaterial && ext.loadMaterial(index);
          });
          break;
        case "texture":
          dependency = this._invokeOne(function(ext) {
            return ext.loadTexture && ext.loadTexture(index);
          });
          break;
        case "skin":
          dependency = this.loadSkin(index);
          break;
        case "animation":
          dependency = this._invokeOne(function(ext) {
            return ext.loadAnimation && ext.loadAnimation(index);
          });
          break;
        case "camera":
          dependency = this.loadCamera(index);
          break;
        default:
          if (dependency = this._invokeOne(function(ext) {
            return ext != this && ext.getDependency && ext.getDependency(type, index);
          }), !dependency)
            throw new Error("Unknown type: " + type);
          break;
      }
      this.cache.add(cacheKey, dependency);
    }
    return dependency;
  }
  /**
   * Requests all dependencies of the specified type asynchronously, with caching.
   *
   * @private
   * @param {string} type
   * @return {Promise<Array<Object>>}
   */
  getDependencies(type) {
    let dependencies = this.cache.get(type);
    if (!dependencies) {
      let parser = this, defs = this.json[type + (type === "mesh" ? "es" : "s")] || [];
      dependencies = Promise.all(defs.map(function(def, index) {
        return parser.getDependency(type, index);
      })), this.cache.add(type, dependencies);
    }
    return dependencies;
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/blob/master/specification/2.0/README.md#buffers-and-buffer-views
   *
   * @private
   * @param {number} bufferIndex
   * @return {Promise<ArrayBuffer>}
   */
  loadBuffer(bufferIndex) {
    let bufferDef = this.json.buffers[bufferIndex], loader = this.fileLoader;
    if (bufferDef.type && bufferDef.type !== "arraybuffer")
      throw new Error("THREE.GLTFLoader: " + bufferDef.type + " buffer type is not supported.");
    if (bufferDef.uri === void 0 && bufferIndex === 0)
      return Promise.resolve(this.extensions[EXTENSIONS.KHR_BINARY_GLTF].body);
    let options = this.options;
    return new Promise(function(resolve, reject) {
      loader.load(LoaderUtils.resolveURL(bufferDef.uri, options.path), resolve, void 0, function() {
        reject(new Error('THREE.GLTFLoader: Failed to load buffer "' + bufferDef.uri + '".'));
      });
    });
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/blob/master/specification/2.0/README.md#buffers-and-buffer-views
   *
   * @private
   * @param {number} bufferViewIndex
   * @return {Promise<ArrayBuffer>}
   */
  loadBufferView(bufferViewIndex) {
    let bufferViewDef = this.json.bufferViews[bufferViewIndex];
    return this.getDependency("buffer", bufferViewDef.buffer).then(function(buffer) {
      let byteLength = bufferViewDef.byteLength || 0, byteOffset = bufferViewDef.byteOffset || 0;
      return buffer.slice(byteOffset, byteOffset + byteLength);
    });
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/blob/master/specification/2.0/README.md#accessors
   *
   * @private
   * @param {number} accessorIndex
   * @return {Promise<BufferAttribute|InterleavedBufferAttribute>}
   */
  loadAccessor(accessorIndex) {
    let parser = this, json = this.json, accessorDef = this.json.accessors[accessorIndex];
    if (accessorDef.bufferView === void 0 && accessorDef.sparse === void 0) {
      let itemSize = WEBGL_TYPE_SIZES[accessorDef.type], TypedArray = WEBGL_COMPONENT_TYPES[accessorDef.componentType], normalized = accessorDef.normalized === !0, array = new TypedArray(accessorDef.count * itemSize);
      return Promise.resolve(new BufferAttribute2(array, itemSize, normalized));
    }
    let pendingBufferViews = [];
    return accessorDef.bufferView !== void 0 ? pendingBufferViews.push(this.getDependency("bufferView", accessorDef.bufferView)) : pendingBufferViews.push(null), accessorDef.sparse !== void 0 && (pendingBufferViews.push(this.getDependency("bufferView", accessorDef.sparse.indices.bufferView)), pendingBufferViews.push(this.getDependency("bufferView", accessorDef.sparse.values.bufferView))), Promise.all(pendingBufferViews).then(function(bufferViews) {
      let bufferView = bufferViews[0], itemSize = WEBGL_TYPE_SIZES[accessorDef.type], TypedArray = WEBGL_COMPONENT_TYPES[accessorDef.componentType], elementBytes = TypedArray.BYTES_PER_ELEMENT, itemBytes = elementBytes * itemSize, byteOffset = accessorDef.byteOffset || 0, byteStride = accessorDef.bufferView !== void 0 ? json.bufferViews[accessorDef.bufferView].byteStride : void 0, normalized = accessorDef.normalized === !0, array, bufferAttribute;
      if (byteStride && byteStride !== itemBytes) {
        let ibSlice = Math.floor(byteOffset / byteStride), ibCacheKey = "InterleavedBuffer:" + accessorDef.bufferView + ":" + accessorDef.componentType + ":" + ibSlice + ":" + accessorDef.count, ib = parser.cache.get(ibCacheKey);
        ib || (array = new TypedArray(bufferView, ibSlice * byteStride, accessorDef.count * byteStride / elementBytes), ib = new InterleavedBuffer2(array, byteStride / elementBytes), parser.cache.add(ibCacheKey, ib)), bufferAttribute = new InterleavedBufferAttribute2(ib, itemSize, byteOffset % byteStride / elementBytes, normalized);
      } else
        bufferView === null ? array = new TypedArray(accessorDef.count * itemSize) : array = new TypedArray(bufferView, byteOffset, accessorDef.count * itemSize), bufferAttribute = new BufferAttribute2(array, itemSize, normalized);
      if (accessorDef.sparse !== void 0) {
        let itemSizeIndices = WEBGL_TYPE_SIZES.SCALAR, TypedArrayIndices = WEBGL_COMPONENT_TYPES[accessorDef.sparse.indices.componentType], byteOffsetIndices = accessorDef.sparse.indices.byteOffset || 0, byteOffsetValues = accessorDef.sparse.values.byteOffset || 0, sparseIndices = new TypedArrayIndices(bufferViews[1], byteOffsetIndices, accessorDef.sparse.count * itemSizeIndices), sparseValues = new TypedArray(bufferViews[2], byteOffsetValues, accessorDef.sparse.count * itemSize);
        bufferView !== null && (bufferAttribute = new BufferAttribute2(bufferAttribute.array.slice(), bufferAttribute.itemSize, bufferAttribute.normalized)), bufferAttribute.normalized = !1;
        for (let i = 0, il = sparseIndices.length; i < il; i++) {
          let index = sparseIndices[i];
          if (bufferAttribute.setX(index, sparseValues[i * itemSize]), itemSize >= 2 && bufferAttribute.setY(index, sparseValues[i * itemSize + 1]), itemSize >= 3 && bufferAttribute.setZ(index, sparseValues[i * itemSize + 2]), itemSize >= 4 && bufferAttribute.setW(index, sparseValues[i * itemSize + 3]), itemSize >= 5) throw new Error("THREE.GLTFLoader: Unsupported itemSize in sparse BufferAttribute.");
        }
        bufferAttribute.normalized = normalized;
      }
      return bufferAttribute;
    });
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/tree/master/specification/2.0#textures
   *
   * @private
   * @param {number} textureIndex
   * @return {Promise<?Texture>}
   */
  loadTexture(textureIndex) {
    let json = this.json, options = this.options, sourceIndex = json.textures[textureIndex].source, sourceDef = json.images[sourceIndex], loader = this.textureLoader;
    if (sourceDef.uri) {
      let handler = options.manager.getHandler(sourceDef.uri);
      handler !== null && (loader = handler);
    }
    return this.loadTextureImage(textureIndex, sourceIndex, loader);
  }
  loadTextureImage(textureIndex, sourceIndex, loader) {
    let parser = this, json = this.json, textureDef = json.textures[textureIndex], sourceDef = json.images[sourceIndex], cacheKey = (sourceDef.uri || sourceDef.bufferView) + ":" + textureDef.sampler;
    if (this.textureCache[cacheKey])
      return this.textureCache[cacheKey];
    let promise = this.loadImageSource(sourceIndex, loader).then(function(texture) {
      texture.flipY = !1, texture.name = textureDef.name || sourceDef.name || "", texture.name === "" && typeof sourceDef.uri == "string" && sourceDef.uri.startsWith("data:image/") === !1 && (texture.name = sourceDef.uri);
      let sampler = (json.samplers || {})[textureDef.sampler] || {};
      return texture.magFilter = WEBGL_FILTERS[sampler.magFilter] || LinearFilter, texture.minFilter = WEBGL_FILTERS[sampler.minFilter] || LinearMipmapLinearFilter, texture.wrapS = WEBGL_WRAPPINGS[sampler.wrapS] || RepeatWrapping, texture.wrapT = WEBGL_WRAPPINGS[sampler.wrapT] || RepeatWrapping, texture.generateMipmaps = !texture.isCompressedTexture && texture.minFilter !== NearestFilter && texture.minFilter !== LinearFilter, parser.associations.set(texture, { textures: textureIndex }), texture;
    }).catch(function() {
      return null;
    });
    return this.textureCache[cacheKey] = promise, promise;
  }
  loadImageSource(sourceIndex, loader) {
    let parser = this, json = this.json, options = this.options;
    if (this.sourceCache[sourceIndex] !== void 0)
      return this.sourceCache[sourceIndex].then((texture) => texture.clone());
    let sourceDef = json.images[sourceIndex], URL = self.URL || self.webkitURL, sourceURI = sourceDef.uri || "", isObjectURL = !1;
    if (sourceDef.bufferView !== void 0)
      sourceURI = parser.getDependency("bufferView", sourceDef.bufferView).then(function(bufferView) {
        isObjectURL = !0;
        let blob = new Blob([bufferView], { type: sourceDef.mimeType });
        return sourceURI = URL.createObjectURL(blob), sourceURI;
      });
    else if (sourceDef.uri === void 0)
      throw new Error("THREE.GLTFLoader: Image " + sourceIndex + " is missing URI and bufferView");
    let promise = Promise.resolve(sourceURI).then(function(sourceURI2) {
      return new Promise(function(resolve, reject) {
        let onLoad = resolve;
        loader.isImageBitmapLoader === !0 && (onLoad = function(imageBitmap) {
          let texture = new Texture(imageBitmap);
          texture.needsUpdate = !0, resolve(texture);
        }), loader.load(LoaderUtils.resolveURL(sourceURI2, options.path), onLoad, void 0, reject);
      });
    }).then(function(texture) {
      return isObjectURL === !0 && URL.revokeObjectURL(sourceURI), assignExtrasToUserData(texture, sourceDef), texture.userData.mimeType = sourceDef.mimeType || getImageURIMimeType(sourceDef.uri), texture;
    }).catch(function(error) {
      throw console.error("THREE.GLTFLoader: Couldn't load texture", sourceURI), error;
    });
    return this.sourceCache[sourceIndex] = promise, promise;
  }
  /**
   * Asynchronously assigns a texture to the given material parameters.
   *
   * @private
   * @param {Object} materialParams
   * @param {string} mapName
   * @param {Object} mapDef
   * @param {string} [colorSpace]
   * @return {Promise<Texture>}
   */
  assignTexture(materialParams, mapName, mapDef, colorSpace) {
    let parser = this;
    return this.getDependency("texture", mapDef.index).then(function(texture) {
      if (!texture) return null;
      if (mapDef.texCoord !== void 0 && mapDef.texCoord > 0 && (texture = texture.clone(), texture.channel = mapDef.texCoord), parser.extensions[EXTENSIONS.KHR_TEXTURE_TRANSFORM]) {
        let transform = mapDef.extensions !== void 0 ? mapDef.extensions[EXTENSIONS.KHR_TEXTURE_TRANSFORM] : void 0;
        if (transform) {
          let gltfReference = parser.associations.get(texture);
          texture = parser.extensions[EXTENSIONS.KHR_TEXTURE_TRANSFORM].extendTexture(texture, transform), parser.associations.set(texture, gltfReference);
        }
      }
      return colorSpace !== void 0 && (texture.colorSpace = colorSpace), materialParams[mapName] = texture, texture;
    });
  }
  /**
   * Assigns final material to a Mesh, Line, or Points instance. The instance
   * already has a material (generated from the glTF material options alone)
   * but reuse of the same glTF material may require multiple threejs materials
   * to accommodate different primitive types, defines, etc. New materials will
   * be created if necessary, and reused from a cache.
   *
   * @private
   * @param {Object3D} mesh Mesh, Line, or Points instance.
   */
  assignFinalMaterial(mesh) {
    let geometry = mesh.geometry, material = mesh.material, useDerivativeTangents = geometry.attributes.tangent === void 0, useVertexColors = geometry.attributes.color !== void 0, useFlatShading = geometry.attributes.normal === void 0;
    if (mesh.isPoints) {
      let cacheKey = "PointsMaterial:" + material.uuid, pointsMaterial = this.cache.get(cacheKey);
      pointsMaterial || (pointsMaterial = new PointsMaterial(), Material.prototype.copy.call(pointsMaterial, material), pointsMaterial.color.copy(material.color), pointsMaterial.map = material.map, pointsMaterial.sizeAttenuation = !1, this.cache.add(cacheKey, pointsMaterial)), material = pointsMaterial;
    } else if (mesh.isLine) {
      let cacheKey = "LineBasicMaterial:" + material.uuid, lineMaterial = this.cache.get(cacheKey);
      lineMaterial || (lineMaterial = new LineBasicMaterial(), Material.prototype.copy.call(lineMaterial, material), lineMaterial.color.copy(material.color), lineMaterial.map = material.map, this.cache.add(cacheKey, lineMaterial)), material = lineMaterial;
    }
    if (useDerivativeTangents || useVertexColors || useFlatShading) {
      let cacheKey = "ClonedMaterial:" + material.uuid + ":";
      useDerivativeTangents && (cacheKey += "derivative-tangents:"), useVertexColors && (cacheKey += "vertex-colors:"), useFlatShading && (cacheKey += "flat-shading:");
      let cachedMaterial = this.cache.get(cacheKey);
      cachedMaterial || (cachedMaterial = material.clone(), useVertexColors && (cachedMaterial.vertexColors = !0), useFlatShading && (cachedMaterial.flatShading = !0), useDerivativeTangents && (cachedMaterial.normalScale && (cachedMaterial.normalScale.y *= -1), cachedMaterial.clearcoatNormalScale && (cachedMaterial.clearcoatNormalScale.y *= -1)), this.cache.add(cacheKey, cachedMaterial), this.associations.set(cachedMaterial, this.associations.get(material))), material = cachedMaterial;
    }
    mesh.material = material;
  }
  getMaterialType() {
    return MeshStandardMaterial;
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/blob/master/specification/2.0/README.md#materials
   *
   * @private
   * @param {number} materialIndex
   * @return {Promise<Material>}
   */
  loadMaterial(materialIndex) {
    let parser = this, json = this.json, extensions = this.extensions, materialDef = json.materials[materialIndex], materialType, materialParams = {}, materialExtensions = materialDef.extensions || {}, pending = [];
    if (materialExtensions[EXTENSIONS.KHR_MATERIALS_UNLIT]) {
      let kmuExtension = extensions[EXTENSIONS.KHR_MATERIALS_UNLIT];
      materialType = kmuExtension.getMaterialType(), pending.push(kmuExtension.extendParams(materialParams, materialDef, parser));
    } else {
      let metallicRoughness = materialDef.pbrMetallicRoughness || {};
      if (materialParams.color = new Color(1, 1, 1), materialParams.opacity = 1, Array.isArray(metallicRoughness.baseColorFactor)) {
        let array = metallicRoughness.baseColorFactor;
        materialParams.color.setRGB(array[0], array[1], array[2], LinearSRGBColorSpace), materialParams.opacity = array[3];
      }
      metallicRoughness.baseColorTexture !== void 0 && pending.push(parser.assignTexture(materialParams, "map", metallicRoughness.baseColorTexture, SRGBColorSpace)), materialParams.metalness = metallicRoughness.metallicFactor !== void 0 ? metallicRoughness.metallicFactor : 1, materialParams.roughness = metallicRoughness.roughnessFactor !== void 0 ? metallicRoughness.roughnessFactor : 1, metallicRoughness.metallicRoughnessTexture !== void 0 && (pending.push(parser.assignTexture(materialParams, "metalnessMap", metallicRoughness.metallicRoughnessTexture)), pending.push(parser.assignTexture(materialParams, "roughnessMap", metallicRoughness.metallicRoughnessTexture))), materialType = this._invokeOne(function(ext) {
        return ext.getMaterialType && ext.getMaterialType(materialIndex);
      }), pending.push(Promise.all(this._invokeAll(function(ext) {
        return ext.extendMaterialParams && ext.extendMaterialParams(materialIndex, materialParams);
      })));
    }
    materialDef.doubleSided === !0 && (materialParams.side = DoubleSide);
    let alphaMode = materialDef.alphaMode || ALPHA_MODES.OPAQUE;
    if (alphaMode === ALPHA_MODES.BLEND ? (materialParams.transparent = !0, materialParams.depthWrite = !1) : (materialParams.transparent = !1, alphaMode === ALPHA_MODES.MASK && (materialParams.alphaTest = materialDef.alphaCutoff !== void 0 ? materialDef.alphaCutoff : 0.5)), materialDef.normalTexture !== void 0 && materialType !== MeshBasicMaterial && (pending.push(parser.assignTexture(materialParams, "normalMap", materialDef.normalTexture)), materialParams.normalScale = new Vector2(1, 1), materialDef.normalTexture.scale !== void 0)) {
      let scale = materialDef.normalTexture.scale;
      materialParams.normalScale.set(scale, scale);
    }
    if (materialDef.occlusionTexture !== void 0 && materialType !== MeshBasicMaterial && (pending.push(parser.assignTexture(materialParams, "aoMap", materialDef.occlusionTexture)), materialDef.occlusionTexture.strength !== void 0 && (materialParams.aoMapIntensity = materialDef.occlusionTexture.strength)), materialDef.emissiveFactor !== void 0 && materialType !== MeshBasicMaterial) {
      let emissiveFactor = materialDef.emissiveFactor;
      materialParams.emissive = new Color().setRGB(emissiveFactor[0], emissiveFactor[1], emissiveFactor[2], LinearSRGBColorSpace);
    }
    return materialDef.emissiveTexture !== void 0 && materialType !== MeshBasicMaterial && pending.push(parser.assignTexture(materialParams, "emissiveMap", materialDef.emissiveTexture, SRGBColorSpace)), Promise.all(pending).then(function() {
      let material = new materialType(materialParams);
      return materialDef.name && (material.name = materialDef.name), assignExtrasToUserData(material, materialDef), parser.associations.set(material, { materials: materialIndex }), materialDef.extensions && addUnknownExtensionsToUserData(extensions, material, materialDef), material;
    });
  }
  /**
   * When Object3D instances are targeted by animation, they need unique names.
   *
   * @private
   * @param {string} originalName
   * @return {string}
   */
  createUniqueName(originalName) {
    let sanitizedName = PropertyBinding.sanitizeNodeName(originalName || "");
    return sanitizedName in this.nodeNamesUsed ? sanitizedName + "_" + ++this.nodeNamesUsed[sanitizedName] : (this.nodeNamesUsed[sanitizedName] = 0, sanitizedName);
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/blob/master/specification/2.0/README.md#geometry
   *
   * Creates BufferGeometries from primitives.
   *
   * @private
   * @param {Array<GLTF.Primitive>} primitives
   * @return {Promise<Array<BufferGeometry>>}
   */
  loadGeometries(primitives) {
    let parser = this, extensions = this.extensions, cache = this.primitiveCache;
    function createDracoPrimitive(primitive) {
      return extensions[EXTENSIONS.KHR_DRACO_MESH_COMPRESSION].decodePrimitive(primitive, parser).then(function(geometry) {
        return addPrimitiveAttributes(geometry, primitive, parser);
      });
    }
    let pending = [];
    for (let i = 0, il = primitives.length; i < il; i++) {
      let primitive = primitives[i], cacheKey = createPrimitiveKey(primitive), cached = cache[cacheKey];
      if (cached)
        pending.push(cached.promise);
      else {
        let geometryPromise;
        primitive.extensions && primitive.extensions[EXTENSIONS.KHR_DRACO_MESH_COMPRESSION] ? geometryPromise = createDracoPrimitive(primitive) : geometryPromise = addPrimitiveAttributes(new BufferGeometry2(), primitive, parser), primitive.mode === WEBGL_CONSTANTS.TRIANGLE_STRIP ? geometryPromise = geometryPromise.then((geometry) => toTrianglesDrawMode(geometry, TriangleStripDrawMode2)) : primitive.mode === WEBGL_CONSTANTS.TRIANGLE_FAN && (geometryPromise = geometryPromise.then((geometry) => toTrianglesDrawMode(geometry, TriangleFanDrawMode2))), cache[cacheKey] = { primitive, promise: geometryPromise }, pending.push(geometryPromise);
      }
    }
    return Promise.all(pending);
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/blob/master/specification/2.0/README.md#meshes
   *
   * @private
   * @param {number} meshIndex
   * @return {Promise<Group|Mesh|SkinnedMesh|Line|Points>}
   */
  loadMesh(meshIndex) {
    let parser = this, json = this.json, extensions = this.extensions, meshDef = json.meshes[meshIndex], primitives = meshDef.primitives, pending = [];
    for (let i = 0, il = primitives.length; i < il; i++) {
      let material = primitives[i].material === void 0 ? createDefaultMaterial(this.cache) : this.getDependency("material", primitives[i].material);
      pending.push(material);
    }
    return pending.push(parser.loadGeometries(primitives)), Promise.all(pending).then(async function(results) {
      let materials = results.slice(0, results.length - 1), geometries = results[results.length - 1], meshes = [];
      for (let i = 0, il = geometries.length; i < il; i++) {
        let geometry = geometries[i], primitive = primitives[i], mesh, material = materials[i];
        if (primitive.mode === WEBGL_CONSTANTS.TRIANGLES || primitive.mode === WEBGL_CONSTANTS.TRIANGLE_STRIP || primitive.mode === WEBGL_CONSTANTS.TRIANGLE_FAN || primitive.mode === void 0) {
          let needsSkinning = meshDef.isSkinnedMesh === !0, hasSkinningAttributes = geometry.hasAttribute("skinIndex") && geometry.hasAttribute("skinWeight");
          needsSkinning && hasSkinningAttributes === !1 && console.warn("THREE.GLTFLoader: Missing skinIndex or skinWeight attributes. Skinning disabled."), mesh = needsSkinning && hasSkinningAttributes ? new SkinnedMesh(geometry, material) : new Mesh(geometry, material), mesh.isSkinnedMesh === !0 && mesh.normalizeSkinWeights();
        } else if (primitive.mode === WEBGL_CONSTANTS.LINES)
          mesh = new LineSegments(geometry, material);
        else if (primitive.mode === WEBGL_CONSTANTS.LINE_STRIP)
          mesh = new Line(geometry, material);
        else if (primitive.mode === WEBGL_CONSTANTS.LINE_LOOP)
          mesh = new LineLoop(geometry, material);
        else if (primitive.mode === WEBGL_CONSTANTS.POINTS)
          mesh = new Points(geometry, material);
        else
          throw new Error("THREE.GLTFLoader: Primitive mode unsupported: " + primitive.mode);
        Object.keys(mesh.geometry.morphAttributes).length > 0 && updateMorphTargets(mesh, meshDef), mesh.name = parser.createUniqueName(meshDef.name || "mesh_" + meshIndex), assignExtrasToUserData(mesh, meshDef), primitive.extensions && addUnknownExtensionsToUserData(extensions, mesh, primitive), parser.assignFinalMaterial(mesh), meshes.push(mesh);
      }
      for (let i = 0, il = meshes.length; i < il; i++)
        parser.associations.set(meshes[i], {
          meshes: meshIndex,
          primitives: i
        });
      if (meshes.length === 1)
        return meshDef.extensions && addUnknownExtensionsToUserData(extensions, meshes[0], meshDef), meshes[0];
      let group = new Group();
      meshDef.extensions && addUnknownExtensionsToUserData(extensions, group, meshDef), parser.associations.set(group, { meshes: meshIndex });
      for (let i = 0, il = meshes.length; i < il; i++)
        group.add(meshes[i]);
      return group;
    });
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/tree/master/specification/2.0#cameras
   *
   * @private
   * @param {number} cameraIndex
   * @return {Promise<Camera>|undefined}
   */
  loadCamera(cameraIndex) {
    let camera, cameraDef = this.json.cameras[cameraIndex], params = cameraDef[cameraDef.type];
    if (!params) {
      console.warn("THREE.GLTFLoader: Missing camera parameters.");
      return;
    }
    return cameraDef.type === "perspective" ? camera = new PerspectiveCamera(MathUtils.radToDeg(params.yfov), params.aspectRatio || 1, params.znear || 1, params.zfar || 2e6) : cameraDef.type === "orthographic" && (camera = new OrthographicCamera(-params.xmag, params.xmag, params.ymag, -params.ymag, params.znear, params.zfar)), cameraDef.name && (camera.name = this.createUniqueName(cameraDef.name)), assignExtrasToUserData(camera, cameraDef), Promise.resolve(camera);
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/tree/master/specification/2.0#skins
   *
   * @private
   * @param {number} skinIndex
   * @return {Promise<Skeleton>}
   */
  loadSkin(skinIndex) {
    let skinDef = this.json.skins[skinIndex], pending = [];
    for (let i = 0, il = skinDef.joints.length; i < il; i++)
      pending.push(this._loadNodeShallow(skinDef.joints[i]));
    return skinDef.inverseBindMatrices !== void 0 ? pending.push(this.getDependency("accessor", skinDef.inverseBindMatrices)) : pending.push(null), Promise.all(pending).then(function(results) {
      let inverseBindMatrices = results.pop(), jointNodes = results, bones = [], boneInverses = [];
      for (let i = 0, il = jointNodes.length; i < il; i++) {
        let jointNode = jointNodes[i];
        if (jointNode) {
          bones.push(jointNode);
          let mat = new Matrix42();
          inverseBindMatrices !== null && mat.fromArray(inverseBindMatrices.array, i * 16), boneInverses.push(mat);
        } else
          console.warn('THREE.GLTFLoader: Joint "%s" could not be found.', skinDef.joints[i]);
      }
      return new Skeleton(bones, boneInverses);
    });
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/tree/master/specification/2.0#animations
   *
   * @private
   * @param {number} animationIndex
   * @return {Promise<AnimationClip>}
   */
  loadAnimation(animationIndex) {
    let json = this.json, parser = this, animationDef = json.animations[animationIndex], animationName = animationDef.name ? animationDef.name : "animation_" + animationIndex, pendingNodes = [], pendingInputAccessors = [], pendingOutputAccessors = [], pendingSamplers = [], pendingTargets = [];
    for (let i = 0, il = animationDef.channels.length; i < il; i++) {
      let channel = animationDef.channels[i], sampler = animationDef.samplers[channel.sampler], target = channel.target, name = target.node, input = animationDef.parameters !== void 0 ? animationDef.parameters[sampler.input] : sampler.input, output = animationDef.parameters !== void 0 ? animationDef.parameters[sampler.output] : sampler.output;
      target.node !== void 0 && (pendingNodes.push(this.getDependency("node", name)), pendingInputAccessors.push(this.getDependency("accessor", input)), pendingOutputAccessors.push(this.getDependency("accessor", output)), pendingSamplers.push(sampler), pendingTargets.push(target));
    }
    return Promise.all([
      Promise.all(pendingNodes),
      Promise.all(pendingInputAccessors),
      Promise.all(pendingOutputAccessors),
      Promise.all(pendingSamplers),
      Promise.all(pendingTargets)
    ]).then(function(dependencies) {
      let nodes = dependencies[0], inputAccessors = dependencies[1], outputAccessors = dependencies[2], samplers = dependencies[3], targets = dependencies[4], tracks = [];
      for (let i = 0, il = nodes.length; i < il; i++) {
        let node = nodes[i], inputAccessor = inputAccessors[i], outputAccessor = outputAccessors[i], sampler = samplers[i], target = targets[i];
        if (node === void 0) continue;
        node.updateMatrix && node.updateMatrix();
        let createdTracks = parser._createAnimationTracks(node, inputAccessor, outputAccessor, sampler, target);
        if (createdTracks)
          for (let k = 0; k < createdTracks.length; k++)
            tracks.push(createdTracks[k]);
      }
      let animation = new AnimationClip2(animationName, void 0, tracks);
      return assignExtrasToUserData(animation, animationDef), animation;
    });
  }
  createNodeMesh(nodeIndex) {
    let json = this.json, parser = this, nodeDef = json.nodes[nodeIndex];
    return nodeDef.mesh === void 0 ? null : parser.getDependency("mesh", nodeDef.mesh).then(function(mesh) {
      let node = parser._getNodeRef(parser.meshCache, nodeDef.mesh, mesh);
      return nodeDef.weights !== void 0 && node.traverse(function(o) {
        if (o.isMesh)
          for (let i = 0, il = nodeDef.weights.length; i < il; i++)
            o.morphTargetInfluences[i] = nodeDef.weights[i];
      }), node;
    });
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/tree/master/specification/2.0#nodes-and-hierarchy
   *
   * @private
   * @param {number} nodeIndex
   * @return {Promise<Object3D>}
   */
  loadNode(nodeIndex) {
    let json = this.json, parser = this, nodeDef = json.nodes[nodeIndex], nodePending = parser._loadNodeShallow(nodeIndex), childPending = [], childrenDef = nodeDef.children || [];
    for (let i = 0, il = childrenDef.length; i < il; i++)
      childPending.push(parser.getDependency("node", childrenDef[i]));
    let skeletonPending = nodeDef.skin === void 0 ? Promise.resolve(null) : parser.getDependency("skin", nodeDef.skin);
    return Promise.all([
      nodePending,
      Promise.all(childPending),
      skeletonPending
    ]).then(function(results) {
      let node = results[0], children = results[1], skeleton = results[2];
      skeleton !== null && node.traverse(function(mesh) {
        mesh.isSkinnedMesh && mesh.bind(skeleton, _identityMatrix);
      });
      for (let i = 0, il = children.length; i < il; i++)
        node.add(children[i]);
      if (node.userData.pivot !== void 0 && children.length > 0) {
        let pivot = node.userData.pivot, pivotChild = children[0];
        node.pivot = new Vector33().fromArray(pivot), node.position.x -= pivot[0], node.position.y -= pivot[1], node.position.z -= pivot[2], pivotChild.position.set(0, 0, 0), delete node.userData.pivot;
      }
      return node;
    });
  }
  // ._loadNodeShallow() parses a single node.
  // skin and child nodes are created and added in .loadNode() (no '_' prefix).
  _loadNodeShallow(nodeIndex) {
    let json = this.json, extensions = this.extensions, parser = this;
    if (this.nodeCache[nodeIndex] !== void 0)
      return this.nodeCache[nodeIndex];
    let nodeDef = json.nodes[nodeIndex], nodeName = nodeDef.name ? parser.createUniqueName(nodeDef.name) : "", pending = [], meshPromise = parser._invokeOne(function(ext) {
      return ext.createNodeMesh && ext.createNodeMesh(nodeIndex);
    });
    return meshPromise && pending.push(meshPromise), nodeDef.camera !== void 0 && pending.push(parser.getDependency("camera", nodeDef.camera).then(function(camera) {
      return parser._getNodeRef(parser.cameraCache, nodeDef.camera, camera);
    })), parser._invokeAll(function(ext) {
      return ext.createNodeAttachment && ext.createNodeAttachment(nodeIndex);
    }).forEach(function(promise) {
      pending.push(promise);
    }), this.nodeCache[nodeIndex] = Promise.all(pending).then(function(objects) {
      let node;
      if (nodeDef.isBone === !0 ? node = new Bone() : objects.length > 1 ? node = new Group() : objects.length === 1 ? node = objects[0] : node = new Object3D(), node !== objects[0])
        for (let i = 0, il = objects.length; i < il; i++)
          node.add(objects[i]);
      if (nodeDef.name && (node.userData.name = nodeDef.name, node.name = nodeName), assignExtrasToUserData(node, nodeDef), nodeDef.extensions && addUnknownExtensionsToUserData(extensions, node, nodeDef), nodeDef.matrix !== void 0) {
        let matrix = new Matrix42();
        matrix.fromArray(nodeDef.matrix), node.applyMatrix4(matrix);
      } else
        nodeDef.translation !== void 0 && node.position.fromArray(nodeDef.translation), nodeDef.rotation !== void 0 && node.quaternion.fromArray(nodeDef.rotation), nodeDef.scale !== void 0 && node.scale.fromArray(nodeDef.scale);
      if (!parser.associations.has(node))
        parser.associations.set(node, {});
      else if (nodeDef.mesh !== void 0 && parser.meshCache.refs[nodeDef.mesh] > 1) {
        let mapping = parser.associations.get(node);
        parser.associations.set(node, { ...mapping });
      }
      return parser.associations.get(node).nodes = nodeIndex, node;
    }), this.nodeCache[nodeIndex];
  }
  /**
   * Specification: https://github.com/KhronosGroup/glTF/tree/master/specification/2.0#scenes
   *
   * @private
   * @param {number} sceneIndex
   * @return {Promise<Group>}
   */
  loadScene(sceneIndex) {
    let extensions = this.extensions, sceneDef = this.json.scenes[sceneIndex], parser = this, scene = new Group();
    sceneDef.name && (scene.name = parser.createUniqueName(sceneDef.name)), assignExtrasToUserData(scene, sceneDef), sceneDef.extensions && addUnknownExtensionsToUserData(extensions, scene, sceneDef);
    let nodeIds = sceneDef.nodes || [], pending = [];
    for (let i = 0, il = nodeIds.length; i < il; i++)
      pending.push(parser.getDependency("node", nodeIds[i]));
    return Promise.all(pending).then(function(nodes) {
      for (let i = 0, il = nodes.length; i < il; i++) {
        let node = nodes[i];
        node.parent !== null ? scene.add(clone(node)) : scene.add(node);
      }
      let reduceAssociations = (node) => {
        let reducedAssociations = /* @__PURE__ */ new Map();
        for (let [key, value] of parser.associations)
          (key instanceof Material || key instanceof Texture) && reducedAssociations.set(key, value);
        return node.traverse((node2) => {
          let mappings = parser.associations.get(node2);
          mappings != null && reducedAssociations.set(node2, mappings);
        }), reducedAssociations;
      };
      return parser.associations = reduceAssociations(scene), scene;
    });
  }
  _createAnimationTracks(node, inputAccessor, outputAccessor, sampler, target) {
    let tracks = [], targetName = node.name ? node.name : node.uuid, targetNames = [];
    function collectMorphTargets(object) {
      object.morphTargetInfluences && targetNames.push(object.name ? object.name : object.uuid);
    }
    PATH_PROPERTIES[target.path] === PATH_PROPERTIES.weights ? (collectMorphTargets(node), node.isGroup && node.children.forEach(collectMorphTargets)) : targetNames.push(targetName);
    let TypedKeyframeTrack;
    switch (PATH_PROPERTIES[target.path]) {
      case PATH_PROPERTIES.weights:
        TypedKeyframeTrack = NumberKeyframeTrack;
        break;
      case PATH_PROPERTIES.rotation:
        TypedKeyframeTrack = QuaternionKeyframeTrack2;
        break;
      case PATH_PROPERTIES.translation:
      case PATH_PROPERTIES.scale:
        TypedKeyframeTrack = VectorKeyframeTrack2;
        break;
      default:
        switch (outputAccessor.itemSize) {
          case 1:
            TypedKeyframeTrack = NumberKeyframeTrack;
            break;
          case 2:
          case 3:
          default:
            TypedKeyframeTrack = VectorKeyframeTrack2;
            break;
        }
        break;
    }
    let interpolation = sampler.interpolation !== void 0 ? INTERPOLATION[sampler.interpolation] : InterpolateLinear, outputArray = this._getArrayFromAccessor(outputAccessor);
    for (let j = 0, jl = targetNames.length; j < jl; j++) {
      let track = new TypedKeyframeTrack(
        targetNames[j] + "." + PATH_PROPERTIES[target.path],
        inputAccessor.array,
        outputArray,
        interpolation
      );
      sampler.interpolation === "CUBICSPLINE" && this._createCubicSplineTrackInterpolant(track), tracks.push(track);
    }
    return tracks;
  }
  _getArrayFromAccessor(accessor) {
    let outputArray = accessor.array;
    if (accessor.normalized) {
      let scale = getNormalizedComponentScale(outputArray.constructor), scaled = new Float32Array(outputArray.length);
      for (let j = 0, jl = outputArray.length; j < jl; j++)
        scaled[j] = outputArray[j] * scale;
      outputArray = scaled;
    }
    return outputArray;
  }
  _createCubicSplineTrackInterpolant(track) {
    track.createInterpolant = function(result) {
      let interpolantType = this instanceof QuaternionKeyframeTrack2 ? GLTFCubicSplineQuaternionInterpolant : GLTFCubicSplineInterpolant;
      return new interpolantType(this.times, this.values, this.getValueSize() / 3, result);
    }, track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline = !0;
  }
};
function computeBounds(geometry, primitiveDef, parser) {
  let attributes = primitiveDef.attributes, box = new Box3();
  if (attributes.POSITION !== void 0) {
    let accessor = parser.json.accessors[attributes.POSITION], min = accessor.min, max = accessor.max;
    if (min !== void 0 && max !== void 0) {
      if (box.set(
        new Vector33(min[0], min[1], min[2]),
        new Vector33(max[0], max[1], max[2])
      ), accessor.normalized) {
        let boxScale = getNormalizedComponentScale(WEBGL_COMPONENT_TYPES[accessor.componentType]);
        box.min.multiplyScalar(boxScale), box.max.multiplyScalar(boxScale);
      }
    } else {
      console.warn("THREE.GLTFLoader: Missing min/max properties for accessor POSITION.");
      return;
    }
  } else
    return;
  let targets = primitiveDef.targets;
  if (targets !== void 0) {
    let maxDisplacement = new Vector33(), vector = new Vector33();
    for (let i = 0, il = targets.length; i < il; i++) {
      let target = targets[i];
      if (target.POSITION !== void 0) {
        let accessor = parser.json.accessors[target.POSITION], min = accessor.min, max = accessor.max;
        if (min !== void 0 && max !== void 0) {
          if (vector.setX(Math.max(Math.abs(min[0]), Math.abs(max[0]))), vector.setY(Math.max(Math.abs(min[1]), Math.abs(max[1]))), vector.setZ(Math.max(Math.abs(min[2]), Math.abs(max[2]))), accessor.normalized) {
            let boxScale = getNormalizedComponentScale(WEBGL_COMPONENT_TYPES[accessor.componentType]);
            vector.multiplyScalar(boxScale);
          }
          maxDisplacement.max(vector);
        } else
          console.warn("THREE.GLTFLoader: Missing min/max properties for accessor POSITION.");
      }
    }
    box.expandByVector(maxDisplacement);
  }
  geometry.boundingBox = box;
  let sphere = new Sphere();
  box.getCenter(sphere.center), sphere.radius = box.min.distanceTo(box.max) / 2, geometry.boundingSphere = sphere;
}
function addPrimitiveAttributes(geometry, primitiveDef, parser) {
  let attributes = primitiveDef.attributes, pending = [];
  function assignAttributeAccessor(accessorIndex, attributeName) {
    return parser.getDependency("accessor", accessorIndex).then(function(accessor) {
      geometry.setAttribute(attributeName, accessor);
    });
  }
  for (let gltfAttributeName in attributes) {
    let threeAttributeName = ATTRIBUTES[gltfAttributeName] || gltfAttributeName.toLowerCase();
    threeAttributeName in geometry.attributes || pending.push(assignAttributeAccessor(attributes[gltfAttributeName], threeAttributeName));
  }
  if (primitiveDef.indices !== void 0 && !geometry.index) {
    let accessor = parser.getDependency("accessor", primitiveDef.indices).then(function(accessor2) {
      geometry.setIndex(accessor2);
    });
    pending.push(accessor);
  }
  return ColorManagement.workingColorSpace !== LinearSRGBColorSpace && "COLOR_0" in attributes && console.warn(`THREE.GLTFLoader: Converting vertex colors from "srgb-linear" to "${ColorManagement.workingColorSpace}" not supported.`), assignExtrasToUserData(geometry, primitiveDef), computeBounds(geometry, primitiveDef, parser), Promise.all(pending).then(function() {
    return primitiveDef.targets !== void 0 ? addMorphTargets(geometry, primitiveDef.targets, parser) : geometry;
  });
}
export {
  GLTFLoader
};
