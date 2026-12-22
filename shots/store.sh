#!/usr/bin/env bash
# store.sh <name> <dir>: commit the pictures to out/<name> on this branch.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d "$2" ] || exit 0
rm -rf "out/$1" && mkdir -p out && cp -r "$2" "out/$1"
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add out && git commit -qm "pictures: $1" || exit 0
for _ in 1 2 3; do
  git pull -q --rebase origin tmp/review-fixes-shots && git push -q origin HEAD:tmp/review-fixes-shots && exit 0
  sleep 3
done
exit 1
