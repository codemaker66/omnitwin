# T-1174: the lint check keeps within its memory

- Status: measured, not yet merged.
- Impact: 3. Effort: an hour. Dependencies: none.
- Source: a trial on a hosted machine of the changes that go out next. The required check Lint ended with "JavaScript heap out of memory" in two of its tasks, with no rule broken: the whole API in one process, and one of the web app's three parts. Both had reached the 4 GB that a process may use there.

## What it changes

`.github/scripts/lint-in-parts.mjs`: the API's files go in two parts (one process took them all before) and the web app's in five (three before). Three parts run at a time, with the small packages taking turns beside them: four at a time left 300 MB of the machine's 16 GB. Every file is still in exactly one part, what to lint is still read from each package's own `lint` script, and the rules are the same.

## What was measured

Whole runs of this check on GitHub's own machines (4 cores, 16 GB), the slowest and tightest that was seen of each:

| | Time | Largest part | Least memory left on the machine |
|---|---|---|---|
| Before, on this master | 308 s | not measured | not measured |
| Now, on this master | 272 s | 3.7 GB | 3.3 GB |
| Before, with the changes that go out next | out of memory in two tasks | 4 GB, the limit | not measured |
| Now, with them | 321 s | 3.8 GB | 3.0 GB |

The job may take 20 minutes, and each task 15. Its own test counts every file of both packages against the folders on disk: each is in exactly one part.

A smaller limit for each process does not help: the types of a part are held as a whole, and the process ends in the middle. When a part comes near 4 GB again, cut it once more in `CUT`: the shares are of the files in the order of their names.
