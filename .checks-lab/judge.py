# Judges every look at the page: each line has to say what React says now, no word more and none less, whatever WebKit did to it.
import json, sys, collections
MARKS = str.maketrans('', '', '\u2039\u203a \u00a0\n')
letters = lambda text: sorted(text.translate(MARKS))
tally = collections.OrderedDict(); shown = collections.Counter(); offered = collections.Counter(); again = collections.Counter(); refused = collections.Counter()
for line in open(sys.argv[1], encoding='utf-8'):
    if line.startswith('WEBKIT'): print('LAB', line.strip()); continue
    if not line.startswith('LOOK '): continue
    try: look = json.loads(line[5:])
    except ValueError: print('LAB   not to be read:', line[:200]); tally.setdefault(('?', '?'), collections.Counter())['broken'] += 1; continue
    page, key = look['look'], (look['look']['guard'], look['way']); t = tally.setdefault(key, collections.Counter())
    t['looks'] += 1
    if 'translation' in look:
        offered[key] += look['translation']['offered']; refused[key] += look['translation']['refused']
        if look['at'] > 0: again[key] += look['translation']['offered']
        t['said in other words'] += any('\u2039' in said for said in page['page'].values())
    if page['lost']: t['page lost'] += 1; continue
    if page['errors']: t['errors'] += 1
    if page['reported']: t['told as a fault of ours'] += 1
    if look['when'] == 'drawn' and not page['focused']: t['the field lost its focus'] += 1
    for name, truth in page['truth'].items():
        said = page['page'].get(name, ''); t['lines'] += 1
        bare = '\u2039' not in said
        if letters(said) != letters(truth) or (bare and said != truth):
            t['lines wrong'] += 1; shown[key] += 1
            if shown[key] <= 4: print(f"LAB   {key[0]}, {key[1]}, step {look['at']}, {look['when']}, {name}: says {said!r}, should say {truth!r}")
        elif bare and look['when'] == 'drawn': t['lines as React drew them'] += 1
bad = 0
for key, t in tally.items():
    print(f"LAB guard {key[0]:4} words {key[1]:6}: {dict(t)}; WebKit offered {offered[key]} paragraphs, {again[key]} of them after React had gone on, and refused {refused[key]}")
    if key[0] == 'new' and (t['lines wrong'] or t['page lost'] or t['errors'] or t['told as a fault of ours'] or t['the field lost its focus'] or not t['said in other words'] or t['looks'] < 40): bad = 1
if not any(key[0] == 'new' for key in tally): bad = 1
print('LAB', 'NOT as it should be' if bad else 'as it should be')
sys.exit(bad)
