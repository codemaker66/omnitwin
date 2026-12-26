# Each mistake is planted once in a clean tree, and the two test files that hold the watcher must turn red. Prints one line for each.
import re, subprocess, sys
FLOWS = [f".github/workflows/{n}.yml" for n in "ci journeys deploy cleanup event-rules production-receipt record-baselines".split()]
read = lambda p: open(p, encoding="utf8").read()
def write(p, s): open(p, "w", encoding="utf8", newline="").write(s)
def swap(old, new, files=FLOWS, times=1):
    for p in files:
        s = read(p); assert s.count(old) == times, (p, s.count(old), old); write(p, s.replace(old, new))
STEP = '      - name: Watch the download of the code\n        run: eval "$WATCH_THE_DOWNLOAD"\n\n'
def one_step_gone():
    s = read(FLOWS[0]); i = s.index(STEP, s.index("  test-web:")); write(FLOWS[0], s[:i] + s[i + len(STEP):])
def step_after_the_checkout():
    s = read(FLOWS[2]); i = s.index(STEP); j = s.index("\n\n", i + len(STEP)) + 2; write(FLOWS[2], s[:i] + s[i + len(STEP):j] + STEP + s[j:])
def condition_gone():
    s = read(FLOWS[0]); c = "        if: github.event_name == 'pull_request' || github.ref_name == github.event.repository.default_branch\n"
    old = STEP.replace("code\n", "code\n" + c); assert s.count(old) == 1; write(FLOWS[0], s.replace(old, STEP))
THREE = '"index-pack|unpack-objects|rev-list"'
PLANTS = {
    "one job has no watcher": one_step_gone,
    "the watcher starts after the checkout": step_after_the_checkout,
    "the scope job's watcher has no condition": condition_gone,
    "one workflow has another text": lambda: swap("--older 210", "--older 260", [FLOWS[3]]),
    "one workflow has no text": lambda: swap("  WATCH_THE_DOWNLOAD: >-\n", "  WATCH: >-\n", [FLOWS[4]]),
    "comes before git's own limit": lambda: swap("--older 200", "--older 120", times=2),
    "a small download is ended although its files are coming": lambda: swap(THREE, '"index-pack|rev-list"'),
    "a large download is ended although its files are coming": lambda: swap(THREE, '"unpack-objects|rev-list"'),
    "a download is ended while its files are checked": lambda: swap(THREE, '"index-pack|unpack-objects"'),
    "it looks the other way round": lambda: swap(f'if ! pgrep -f {THREE} && pgrep --older 200 git-remote-http; then', f'if pgrep --older 200 git-remote-http && ! pgrep -f {THREE}; then'),
    "a note in the text of one workflow": lambda: swap("    set +e; until", "    # Only while no file has come.\n    set +e; until", [FLOWS[2]]),
    "a note at the end of a line of it": lambda: swap("grep -A 1 git-remote;", "grep -A 1 git-remote; # the connection", [FLOWS[2]]),
    "a line of it stands deeper": lambda: swap("    pkill --older 200", "      pkill --older 200", [FLOWS[2]]),
    "a download is never ended": lambda: swap("    pkill --older 200 ^git; sleep 10; pkill -KILL --older 210 ^git;\n", "    pkill --older 200 ^svn; sleep 10; pkill -KILL --older 210 ^svn;\n"),
    "a program that stands still is not ended": lambda: swap(" sleep 10; pkill -KILL --older 210 ^git;", " sleep 10;"),
    "the log does not say why": lambda: swap("/fd/1;", "/fd/9;"),
    "the log does not say how far it had come": lambda: swap("tail -n 40 /tmp/download.log", "tail -n 0 /tmp/download.log"),
    "the key's line is printed": lambda: swap(" | grep -vi authorization", ""),
    "the key is printed when it stands in a program's own line": lambda: swap("download.log; } | grep -vi authorization >", "download.log | grep -vi authorization; } >"),
    "git keeps the files in its account": lambda: swap("  GIT_TRACE_CURL_NO_DATA: 1\n", ""),
    "stops where the log cannot be found": lambda: swap("    set +e; until", "    until"),
    "the watcher never goes": lambda: swap("until [ -e package.json ]", "until [ -e no-such-file ]"),
}
if len(sys.argv) > 1: PLANTS = dict(list(PLANTS.items())[int(sys.argv[1])::int(sys.argv[2])])
missed = 0
for name, plant in PLANTS.items():
    plant()
    changed = subprocess.run(["git", "diff", "--stat", "--", ".github/workflows"], capture_output=True, text=True).stdout.strip().split("\n")[-1]
    out = subprocess.run(["node", "--test", "--test-reporter=tap", ".github/scripts/silent-downloads.test.mjs", ".github/scripts/record-only-scope.test.mjs"], capture_output=True, text=True).stdout
    red = re.findall(r"^not ok \d+ - (.*)$", out, re.M); missed += not red
    print(f"LAB plant {name}: {'CAUGHT ' + ' | '.join(red)[:220] if red else 'SLIPPED THROUGH'} ({changed})", flush=True)
    subprocess.run(["pkill", "-KILL", "git-remote-http"]); subprocess.run(["git", "checkout", "-q", "HEAD", "--", *FLOWS], check=True)
print(f"LAB plants: {len(PLANTS) - missed} of {len(PLANTS)} caught"); sys.exit(missed)
