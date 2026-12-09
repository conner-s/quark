#!/usr/bin/env bash
# Inventory the upstream-bound features riding on integration: one record per
# fix/* and feat/* branch (local, or on origin only), with everything needed to
# decide whether it can be opened as an upstream PR. Moves no ref.
#
# usage: inventory.sh [onto=upstream/main] [stack=integration]
set -euo pipefail

onto=${1:-upstream/main}
stack=${2:-integration}

cd "$(git rev-parse --show-toplevel)"

# Keep in step with the "Carried means …" list in CLAUDE.md's fork-layout section.
carried_re='^(design/|\.design-sync/|\.claude/skills/(fork-sync|upstream-pr)/|scripts/(extract-ds-slice|validate-ds-bundle)\.mjs$|src-tauri/deny\.toml$|t3\.json$|PATCHES\.md$|CONTRIBUTING-FORK\.md$)'

repo_of() { git remote get-url "$1" | sed -E 's#^(git@|https://)github\.com[:/]##; s#\.git$##'; }
upstream_repo=$(repo_of upstream)
fork_owner=$(repo_of origin); fork_owner=${fork_owner%%/*}
# Only the upstream-bound table: carried rows also name branches in passing.
patches=$(git show "$stack:PATCHES.md" 2>/dev/null \
  | sed -n '/^## Upstream work riding/,/^### Landed upstream/p' || true)
short() { git rev-parse --short "$1"; }
version_at() { git show "$1:package.json" | sed -nE 's/^  "version": "([^"]+)".*/\1/p'; }
upstream_version=$(version_at "$onto")

# Candidate branches: local fix/* feat/*, plus any that exist only on origin.
declare -A ref=()
for b in $(git for-each-ref --format='%(refname:short)' refs/heads/fix refs/heads/feat); do ref[$b]=$b; done
for r in $(git for-each-ref --format='%(refname:short)' refs/remotes/origin/fix refs/remotes/origin/feat); do
  b=${r#origin/}; [ -n "${ref[$b]:-}" ] || ref[$b]=$r
done
mapfile -t branches < <(printf '%s\n' "${!ref[@]}" | sort)

# Subjects present on the stack, and on every fix/feat/carry branch (for orphans).
declare -A on_stack=() on_branch=()
while IFS= read -r s; do on_stack[$s]=1; done < <(git log --no-merges --format=%s "$onto..$stack")
for r in "${ref[@]}" $(git for-each-ref --format='%(refname:short)' refs/heads/carry); do
  while IFS= read -r s; do on_branch[$s]=1; done < <(git log --no-merges --format=%s "$(git merge-base "$r" "$onto")..$r")
done

# Upstream PRs whose head is a fork branch: branch -> "#n STATE[ draft] url"
declare -A pr=()
pr_status=ok
if prs=$(gh pr list -R "$upstream_repo" --state all --limit 300 \
    --json number,state,isDraft,url,headRefName,headRepositoryOwner 2>/dev/null); then
  while IFS=$'\t' read -r head line; do
    pr[$head]="${pr[$head]:+${pr[$head]}; }$line"
  done < <(jq -r --arg o "$fork_owner" '.[] | select(.headRepositoryOwner.login == $o)
    | [.headRefName, "#\(.number) \(.state)\(if .isDraft then " draft" else "" end) \(.url)"] | @tsv' <<<"$prs")
else
  pr_status="unavailable (gh failed)"
fi

# Worktree each local branch is checked out in.
declare -A wt=()
while read -r key val; do
  case $key in worktree) path=$val ;; branch) wt[${val#refs/heads/}]=$path ;; esac
done < <(git worktree list --porcelain)

echo "# Upstream-bound inventory: $stack over $onto ($(short "$onto"), v$upstream_version)"
echo "upstream PRs from $fork_owner on $upstream_repo: $pr_status"
echo

for b in "${branches[@]}"; do
  r=${ref[$b]}
  base=$(git merge-base "$r" "$onto")
  n=$(git rev-list --count --no-merges "$onto..$r")
  behind=$(git rev-list --count "$r..$onto")

  # Stacking: the nearest other candidate whose tip is an ancestor of this one.
  parent="" own_from=$onto best=0
  for p in "${branches[@]}"; do
    [ "$p" = "$b" ] && continue
    pr_ref=${ref[$p]}
    pn=$(git rev-list --count --no-merges "$onto..$pr_ref")
    [ "$pn" -gt 0 ] || continue
    if git merge-base --is-ancestor "$pr_ref" "$r" && [ "$pn" -gt "$best" ]; then
      parent=$p own_from=$pr_ref best=$pn
    fi
  done
  stale_stack=""
  if [ -z "$parent" ]; then
    for p in "${branches[@]}"; do
      [ "$p" = "$b" ] && continue
      git merge-base --is-ancestor "$r" "${ref[$p]}" && continue   # p is stacked on b
      shared=$(comm -12 <(git log --no-merges --format=%s "$onto..$r" | sort) \
                        <(git log --no-merges --format=%s "$onto..${ref[$p]}" | sort) | wc -l)
      [ "$shared" -gt 0 ] && stale_stack+="${stale_stack:+, }$p ($shared shared subjects)"
    done
  fi
  own=$(git rev-list --count --no-merges "$own_from..$r")

  echo "## $b"
  echo "ref: $r @ $(short "$r")"
  if [ "$n" -eq 0 ] || [ -z "$(git cherry "$onto" "$r" | grep '^+' || true)" ]; then
    echo "state: LANDED (every commit is patch-equivalent to one on $onto)"
  fi
  echo "commits: $own own${parent:+ (+$((n - own)) from $parent)}"
  git log --no-merges --format='  %h %s' "$own_from..$r"
  if [ "$behind" -eq 0 ]; then echo "base: current"; else echo "base: STALE, $behind commits behind $onto (forked at $(short "$base"))"; fi
  [ -n "$parent" ] && echo "stacked on: $parent"
  [ -n "$stale_stack" ] && echo "STALE STACK: shares commits with $stale_stack but is not built on its tip"

  files=$(git diff --name-only "$onto...$r")
  own_files=$(git diff --name-only "$own_from" "$r")
  echo "files${parent:+ (own)}: $(wc -l <<<"$own_files" | tr -d ' ') ($(tr '\n' ' ' <<<"$own_files" | cut -c1-300))"
  leaks=$(grep -E "$carried_re" <<<"$files" || true)
  git diff "$onto...$r" -- nix/package.nix | grep -q '^+.*CARGO_PROFILE_RELEASE_LTO' && leaks+="${leaks:+ }nix/package.nix (LTO line)"
  if [ -n "$leaks" ]; then echo "CARRIED LEAK: $(tr '\n' ' ' <<<"$leaks")"; fi
  grep -qx 'CLAUDE.md' <<<"$files" && echo "note: touches CLAUDE.md (upstream-owned; make sure no fork-layout text came along)"

  v=$(version_at "$r")
  if [ "$v" = "$upstream_version" ]; then echo "version: $v (no bump yet)"; else echo "version: bumped to $v (upstream $upstream_version)"; fi

  if o=$(git rev-parse -q --verify "refs/remotes/origin/$b"); then
    l=$(git rev-parse "$r")
    if [ "$o" = "$l" ]; then echo "origin: in sync"
    elif git merge-base --is-ancestor "$o" "$l"; then echo "origin: local is $(git rev-list --count "$o..$l") ahead (needs push)"
    elif git merge-base --is-ancestor "$l" "$o"; then echo "origin: local is $(git rev-list --count "$l..$o") BEHIND"
    else echo "origin: DIVERGED (needs --force-with-lease after review)"; fi
  else
    echo "origin: not pushed"
  fi

  missing=0
  while IFS= read -r s; do [ -n "${on_stack[$s]:-}" ] || missing=$((missing + 1)); done \
    < <(git log --no-merges --format=%s "$own_from..$r")
  if [ "$missing" -eq 0 ]; then echo "on $stack: yes"; else echo "on $stack: $missing of $own own commits missing"; fi

  [ -n "${wt[$b]:-}" ] && echo "worktree: ${wt[$b]}$( [ -n "$(git -C "${wt[$b]}" status --porcelain)" ] && echo ' (DIRTY)')"
  echo "upstream PR: ${pr[$b]:-none}"

  row=$(grep -F "\`$b\`" <<<"$patches" | head -1 || true)
  if [ -n "$row" ]; then
    echo "PATCHES.md: $(cut -d'|' -f2 <<<"$row" | sed 's/^ *//; s/ *$//')"
    echo "  status: $(cut -d'|' -f6 <<<"$row" | sed 's/^ *//' | cut -c1-160)…"
  else
    echo "PATCHES.md: no row"
  fi
  echo
done

echo "## Orphans on $stack"
echo "Commits with no fix/feat/carry source branch whose files are not all carried:"
found=0
for c in $(git rev-list --reverse --no-merges "$onto..$stack"); do
  s=$(git log -1 --format=%s "$c")
  [ -n "${on_branch[$s]:-}" ] && continue
  if git diff-tree --no-commit-id --name-only -r "$c" | grep -Evq "$carried_re|^CLAUDE\.md$"; then
    echo "  $(short "$c") $s"; found=1
  fi
done
[ "$found" -eq 1 ] || echo "  none"
