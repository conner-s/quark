#!/usr/bin/env bash
# Find integration commits whose source branch is gone, and collect evidence
# of where each came from. Matches by changed lines first, then subject,
# against every fix/*, feat/* and carry/* branch, local or on origin. Moves
# no ref; the only network calls are `git ls-remote origin` and `gh api`.
#
# usage: orphans.sh [onto=upstream/main] [stack=integration]
set -euo pipefail

onto=${1:-upstream/main}
stack=${2:-integration}

cd "$(git rev-parse --show-toplevel)"
common=$(git rev-parse --git-common-dir)

# Keep in step with inventory.sh and the "Carried means …" list in CLAUDE.md.
carried_re='^(design/|\.design-sync/|\.claude/skills/(fork-sync|upstream-pr)/|scripts/(extract-ds-slice|validate-ds-bundle)\.mjs$|src-tauri/deny\.toml$|t3\.json$|PATCHES\.md$|CONTRIBUTING-FORK\.md$|CLAUDE\.md$)'

repo_of() { git remote get-url "$1" | sed -E 's#^(git@|https://)github\.com[:/]##; s#\.git$##'; }
fork_repo=$(repo_of origin)
upstream_repo=$(repo_of upstream)
short() { git rev-parse --short "$1"; }
# The lines a commit adds and removes, sorted: unlike patch-id this ignores
# context, so a commit replayed beside different neighbours still matches.
changed() { git diff-tree -p --no-commit-id -r "$1" | grep -E "^[+-]" | grep -Ev "^(\+\+\+|---) " | sort || true; }
fp() { changed "$1" | sha1sum | cut -c1-16; }
sources() { git log -1 --format=%B "$1" | sed -nE 's/^\(cherry picked from commit ([0-9a-f]{7,40})\)$/\1/p'; }

refs=$(git for-each-ref --format='%(refname:short)' \
  refs/heads/fix refs/heads/feat refs/heads/carry \
  refs/remotes/origin/fix refs/remotes/origin/feat refs/remotes/origin/carry)

# Fingerprint and subject of every branch commit -> the branches carrying it.
declare -A by_pid=() by_subject=() commit_of=()
for r in $refs; do
  b=${r#origin/}
  for c in $(git rev-list --no-merges "$(git merge-base "$r" "$onto")..$r"); do
    pid=$(fp "$c")
    [[ " ${by_pid[$pid]:-} " == *" $b "* ]] || by_pid[$pid]+="${by_pid[$pid]:+ }$b"
    s=$(git log -1 --format=%s "$c")
    [[ " ${by_subject[$s]:-} " == *" $b "* ]] || by_subject[$s]+="${by_subject[$s]:+ }$b"
    commit_of["$b $s"]=$c
  done
done

declare -A upstream_subject=()
while IFS= read -r s; do upstream_subject[$s]=1; done < <(git log --no-merges --format=%s "$(git merge-base "$stack" "$onto")..$onto")

reflogs=("$common/logs/HEAD")
for f in "$common"/worktrees/*/logs/HEAD; do [ -f "$f" ] && reflogs+=("$f"); done

# branch_from_reflogs <sha-prefixes…> -- <subject>: branch names a reflog shows
# HEAD on when it moved to one of the shas, or recorded a commit with the subject.
branch_from_reflogs() {
  local shas=() subj
  while [ "$1" != -- ]; do shas+=("$1"); shift; done
  subj=$2
  for f in "${reflogs[@]}"; do
    awk -F'\t' -v subj="$subj" -v shas="${shas[*]}" -v wt="$f" '
      BEGIN { n = split(shas, s, " ") }
      $2 ~ /^checkout: moving from / { b = $2; sub(/^.* to /, "", b); next }
      {
        split($1, h, " "); hit = 0
        for (i = 1; i <= n; i++) if (index(h[2], s[i]) == 1) hit = 1
        m = $2; sub(/^[^:]*: /, "", m)
        if (m == subj) hit = 1
        if (hit && b != "" && b !~ /^[0-9a-f]+$/ && b != "integration") print b
      }' "$f"
  done | sort -u | tr '\n' ' '
}

# pushed_to <repo> <sha>: PRs that hold the commit, and whether GitHub knows it.
# GitHub resolves any commit in the fork network from either repo, so a hit
# means pushed somewhere, not pushed to <repo>.
pushed_to() {
  local repo=$1 sha=$2 out
  out=$(gh api "repos/$repo/commits/$sha/pulls" --jq '.[] | "#\(.number) \(.state) \(.head.ref)"' 2>/dev/null | tr '\n' ';') || out=""
  [ -n "$out" ] && echo "$repo PRs: $out"
  if gh api "repos/$repo/commits/$sha" --silent 2>/dev/null; then
    out=$(gh api "repos/$repo/commits/$sha/branches-where-head" --jq '.[].name' 2>/dev/null | tr '\n' ' ') || out=""
    echo "known to GitHub via $repo (pushed at least once)${out:+, head of: $out}"
  fi
}

echo "# Orphans: $stack commits with no live source branch ($onto..$stack)"
echo
orphans=0 drift=0
for c in $(git rev-list --reverse --no-merges "$onto..$stack"); do
  pid=$(fp "$c")
  files=$(git diff-tree --no-commit-id --name-only -r "$c")
  grep -Evq "$carried_re" <<<"$files" || continue
  [ -n "${by_pid[$pid]:-}" ] && continue
  s=$(git log -1 --format=%s "$c")
  if [ -n "${by_subject[$s]:-}" ]; then
    echo "DRIFT $(short "$c") $s"
    for b in ${by_subject[$s]}; do
      bc=${commit_of["$b $s"]}
      only_stack=$(comm -23 <(changed "$c") <(changed "$bc") | wc -l)
      only_branch=$(comm -13 <(changed "$c") <(changed "$bc") | wc -l)
      echo "  vs $b $(short "$bc"): $only_stack changed lines only on $stack, $only_branch only on the branch"
      echo "  see: git range-diff $(short "$bc")^! $(short "$c")^!"
    done
    drift=$((drift + 1))
    continue
  fi

  orphans=$((orphans + 1))
  echo "ORPHAN $(short "$c") $s"
  echo "  files: $(tr '\n' ' ' <<<"$files")"
  [ -n "${upstream_subject[$s]:-}" ] && echo "  upstream has a commit with this subject: probably landed in another form"
  srcs=$(sources "$c" | tr '\n' ' ')
  for x in $srcs; do
    if git cat-file -e "$x^{commit}" 2>/dev/null; then
      held=$(git for-each-ref --contains "$x" --format='%(refname:short)' | { grep -Ev '^(origin/)?(integration|HEAD)$|^origin$' || true; } | head -6 | tr '\n' ' ')
      echo "  cherry-picked from $x: object present${held:+, still in: $held}"
    else
      echo "  cherry-picked from $x: object gone locally"
    fi
    pushed_to "$fork_repo" "$x" | sed 's/^/    /'
  done
  held=$(git for-each-ref --contains "$c" --format='%(refname:short)' | { grep -Ev '^(origin/)?(integration|HEAD)$|^origin$' || true; } | head -6 | tr '\n' ' ')
  [ -n "$held" ] && echo "  this commit is also in: $held"
  # shellcheck disable=SC2086
  names=$(branch_from_reflogs $(short "$c") $srcs -- "$s")
  [ -n "$names" ] && echo "  reflogs show it made on: $names"
  gh api "repos/$upstream_repo/commits/$c/pulls" --jq '.[] | "  upstream PR #\(.number) \(.state) \(.html_url)"' 2>/dev/null || true
  hit=$(git show "$stack:PATCHES.md" | grep -nF -e "$(short "$c")" -e "$s" | cut -c1-160 || true)
  [ -n "$hit" ] && echo "  PATCHES.md: $hit"
  echo
done
[ "$orphans$drift" = 00 ] && echo "none: every non-carried commit matches a live branch by content"
echo

echo "# Branch bookkeeping"
live=$(git ls-remote --heads origin 2>/dev/null | sed 's#.*refs/heads/##') || live=""
for r in $(git for-each-ref --format='%(refname:short)' refs/remotes/origin/fix refs/remotes/origin/feat refs/remotes/origin/carry); do
  grep -qx "${r#origin/}" <<<"$live" || echo "DELETED ON ORIGIN: ${r#origin/} (stale tracking ref $r; local branch $(git rev-parse -q --verify "refs/heads/${r#origin/}" >/dev/null && echo kept || echo gone))"
done
table=$(git show "$stack:PATCHES.md" | sed -n '/^## Upstream work riding/,/^### Landed upstream/p')
for b in $(grep -oE '^\| [^|]+ \| `(fix|feat)/[^`]+`' <<<"$table" | grep -oE '(fix|feat)/[^`]+'); do
  git rev-parse -q --verify "refs/heads/$b" >/dev/null && continue
  grep -qx "$b" <<<"$live" && continue
  echo "MISSING BRANCH: PATCHES.md lists $b, which exists neither locally nor on origin"
done
echo "(end)"
