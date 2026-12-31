# T-1174: the lint check keeps within its memory

- Status: in progress.
- Impact: 3. Effort: an hour. Dependencies: none.
- Source: a trial on a hosted machine of the changes that go out next. The required check Lint ended with "JavaScript heap out of memory" in two of its tasks, with no rule broken: the whole API in one process, and one of the web app's three parts. Both had reached the 4 GB that a process may use there.

## What it changes

`.github/scripts/lint-in-parts.mjs`: the API's files go in two parts (one process took them all before) and the web app's in five (three before). Three parts run at a time, with the small packages taking turns beside them: four at a time left 300 MB of the machine's 16 GB. Every file is still in exactly one part, what to lint is still read from each package's own `lint` script, and the rules are the same.
