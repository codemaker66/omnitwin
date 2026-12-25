"""Do the price lists stand and look as they did? Compares what the two rounds of pictures wrote down."""
import glob, json, os, sys
out = os.environ["LAB_OUT"]; bad = 0; seen = 0
for before in sorted(glob.glob(f"{out}/before-prices-*.json")):
    after = before.replace("before-prices", "after-prices"); seen += 1
    a, b = json.load(open(before)), json.load(open(after))
    png = open(before[:-5] + ".png", "rb").read() == open(after[:-5] + ".png", "rb").read()
    differ = [(x, y) for x, y in zip(a["words"], b["words"]) if x != y]
    same = a["height"] == b["height"] and len(a["words"]) == len(b["words"]) and not differ
    print(os.path.basename(before)[14:-5], "words the same" if same else "WORDS DIFFER", "| picture", "the same byte for byte" if png else "not byte for byte", flush=True)
    for x, y in differ[:6]: print("   before", x, "\n   after ", y)
    bad += not same
print(seen, "pairs,", bad, "differ"); sys.exit(1 if bad or seen != 8 else 0)
