# plan.py <plan.json> <statement.sql> [names]: time, rows read, plan steps, estimated cost, and at how many places tables are read against how often the statement names them. "names" prints the names read too often.
import json, re, sys, collections
raw = open(sys.argv[1], encoding="utf-8").read(); start = raw.find("[")
if start < 0: print("no plan: " + raw[:200]); sys.exit(1)
top = json.loads(raw[start:])[0]; plan = top["Plan"]; text = open(sys.argv[2], encoding="utf-8").read()
named = collections.Counter(re.findall(r'"(\w+)"\s+as\s+"?(\w+)"?', text)); read = collections.Counter(); steps = 0; rows = 0
def walk(p):
    global steps, rows
    steps += 1; loops = p.get("Actual Loops", 0)
    if "Relation Name" in p:
        read[(p["Relation Name"], re.sub(r"_\d+$", "", p["Alias"]))] += 1
        rows += loops * (p.get("Actual Rows", 0) + p.get("Rows Removed by Filter", 0) + p.get("Rows Removed by Index Recheck", 0))
    for c in p.get("Plans", []): walk(c)
walk(plan)
over = {k: v for k, v in read.items() if v > named[k]}
out = []
if "Execution Time" in top: out.append(f"{top['Execution Time']:.0f} ms, planning {top.get('Planning Time', 0):.0f} ms, {plan.get('Actual Rows', 0):.0f} people, {rows:,.0f} rows read")
out.append(f"{steps} plan steps, estimated cost {plan['Total Cost']:,.0f}, tables read at {sum(read.values())} places for {sum(named[k] for k in read)} names, {len(over)} names read more often than written")
if "JIT" in top: j = top["JIT"]; out.append(f"compiler: {j['Functions']} functions, {j.get('Timing', {}).get('Total', 0):.0f} ms, {', '.join(k for k, v in j.get('Options', {}).items() if v)}")
print("; ".join(out))
if "names" in sys.argv: print("   " + ", ".join(f"{t} {a} {v} for {named[(t, a)]}" for (t, a), v in sorted(over.items(), key=lambda x: -x[1])[:8]))
