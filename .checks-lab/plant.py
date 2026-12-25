"""Plants one mistake at a time, runs the command that should notice it, and puts the file back.
   python3 .checks-lab/plant.py <checkout> <plan.json>"""
import json, os, subprocess, sys
sys.stdout.reconfigure(encoding="utf-8")
tree, plan, *only = sys.argv[1:]
tree = tree.replace("\\", "/")
if os.environ.get("GITHUB_ACTIONS") != "true":
    sys.exit("only on a hosted runner")
status = lambda: subprocess.run(["git", "-C", tree, "status", "--porcelain", "--untracked-files=no"], capture_output=True, text=True).stdout.strip()
if status():
    sys.exit("refused: the tree has changes of its own")
def run(cwd, cmd):
    r = subprocess.run(cmd, cwd=f"{tree}/{cwd}", capture_output=True, env=dict(os.environ, NO_COLOR="1", FORCE_COLOR="0", CI="1"), shell=False)
    return r.returncode, (r.stdout + r.stderr).decode("utf8", "replace")
green, missed = {}, []
for f in json.load(open(plan, encoding="utf8")):
    if only and f["name"] not in only:
        continue
    key = json.dumps([f["cwd"], f["cmd"]])
    if key not in green:
        green[key], text = run(f["cwd"], f["cmd"])
        print("unplanted:", " ".join(f["cmd"])[-90:], "exit", green[key], flush=True)
        if green[key]:
            print(text[-1500:])
    if green[key]:
        missed.append(f["name"] + " (not green unplanted)")
        continue
    path = f"{tree}/{f['file']}"
    kept = open(path, "rb").read()
    text = kept.decode("utf8")
    eol = "\r\n" if "\r\n" in text else "\n"
    f = dict(f, **{k: f[k].replace("\r\n", "\n").replace("\n", eol) for k in ("old", "new")})
    if text.count(f["old"]) != 1:
        missed.append(f["name"] + f" (text stands {text.count(f['old'])} times)")
        continue
    try:
        open(path, "wb").write(text.replace(f["old"], f["new"]).encode("utf8"))
        code, out = run(f["cwd"], f["cmd"])
    finally:
        open(path, "wb").write(kept)
    said = [l.strip()[:170] for l in out.splitlines() if l.startswith(("FAIL", "not ok", "ERROR:")) or " FAIL " in l or l.startswith("AssertionError")][:2]
    print(("CAUGHT " if code else "SURVIVED ") + f["name"], "|", " / ".join(said), flush=True)
    if code and not said:
        i = out.find("Error:"); print(out[max(0, i - 200):i + 1100] if i >= 0 else out[-1100:], flush=True)
    if not code:
        missed.append(f["name"])
print("tree clean:", not status())
print("ALL CAUGHT" if not missed else "OPEN: " + "; ".join(missed))
sys.exit(1 if missed else 0)
