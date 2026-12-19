#!/usr/bin/env bash
# The repository's own check of added lines before a push (.github/scripts/public-lines.mjs, its before-push reading),
# asked of this change as the push will carry it. The lab's own commit is already public, so the command run as it is
# would read nothing here: instead one commit is made on the default branch, holding the candidate's tree without this
# folder, its message the words of every commit the push carries that is not yet public (before-push-messages.txt, less the co-author
# trailer, which names no folder and which the lab's own files may not carry), and only the default
# branch counts as public. The check then reads every line the change adds against the default branch, and those
# words. From the root:
#   bash .audit-lab/before-push.sh <the default branch's commit>
set -eu
base="${1:?give the default branch commit}"
git fetch --quiet --depth=1 origin "$base"
base=$(git rev-parse FETCH_HEAD)
index="$(mktemp -d)/index"
GIT_INDEX_FILE="$index" git read-tree HEAD
GIT_INDEX_FILE="$index" git rm -r -q --cached .audit-lab
tree=$(GIT_INDEX_FILE="$index" git write-tree)
commit=$(GIT_AUTHOR_NAME=lab GIT_AUTHOR_EMAIL=nobody GIT_COMMITTER_NAME=lab GIT_COMMITTER_EMAIL=nobody \
  git commit-tree "$tree" -p "$base" -F .audit-lab/before-push-messages.txt)
git update-ref refs/remotes/public/default "$base"
echo "the change as one commit ${commit:0:9} on ${base:0:9}: $(git diff --name-only "$base" "$commit" | wc -l) files changed, $(grep -c '' .audit-lab/before-push-messages.txt) lines of commit words"
node --input-type=module -e '
import { findingsBeforePush, report } from "./.github/scripts/public-lines.mjs";
const findings = findingsBeforePush(process.argv[1], "public");
process.stdout.write(report(findings, false));
process.exitCode = findings.length > 0 ? 1 : 0;
' "$commit"
