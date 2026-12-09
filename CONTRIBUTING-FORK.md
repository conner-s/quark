# Working on this fork

`conner-s/quark` is a fork of [`MCPlummet/quark`](https://github.com/MCPlummet/quark).
This file describes how the branches are laid out and how to keep them in sync. For the
project's own contributor docs see [CLAUDE.md](CLAUDE.md) and [DESIGN.md](DESIGN.md).

## Layout

```text
upstream/main  ────────────────────────────►
                    │
origin/main    ─────┘  exact mirror of upstream, zero unique commits
                    │
fix/<topic>     ────┤   one per upstreamable change, branched off upstream/main
feat/<topic>    ────┤
                    │
integration     ────┴──► everything above, plus the carried patches
```

- **`main`** is a read-only mirror. Never commit to it. If `git log upstream/main..main`
  prints anything, something went wrong.
- **`fix/*` / `feat/*`** each hold exactly one logical change, branched off
  `upstream/main`, and are what PRs are opened from. No carried patches ever land here.
- **`integration`** is the branch to build and run from. It is every upstream-bound branch
  stacked in order, then the carried patches on top.
- **Carried patches** are documented in [PATCHES.md](PATCHES.md), with a stated reason
  each one is not upstreamable.

## Remotes

```text
origin     git@github.com:conner-s/quark.git      (fetch + push)
upstream   https://github.com/MCPlummet/quark.git (fetch only — push URL is DISABLED)
```

The upstream push URL is deliberately set to `DISABLED` so an absent-minded `git push
upstream` fails loudly instead of trying to write to someone else's repository.

## Starting a change

```bash
git fetch upstream
git switch -c fix/<topic> upstream/main     # branch off upstream, NEVER off integration
```

Work, commit, then fold it into `integration` so local builds pick it up:

```bash
git switch integration
git cherry-pick -x <first>..<last>          # -x records provenance; always pass it
```

Keep the upstream-bound commits *below* the carried patches on `integration`. If the
carried patches are already on top, rebase the new work underneath rather than appending
above it — the ordering is what makes post-merge cleanup a one-liner.

## Before opening a PR

Prove the branch stands alone. A change developed against `integration` can silently
depend on a carried patch. The `upstream-pr` Claude Code skill
(`.claude/skills/upstream-pr/`) runs these checks, bumps the version and opens the PR
for each branch you select.

```bash
git switch fix/<topic>
git log --oneline upstream/main..HEAD       # only this change's commits
git diff --stat upstream/main...HEAD        # only files this change should touch — no design/
npx tsc --noEmit && pnpm test
pnpm build && cd src-tauri && cargo test    # the Rust build embeds dist/, which is gitignored
```

Run the suite against `upstream/main` + this branch **only**, never via `integration`. If
it fails, the missing dependency is exactly what has to be included in the PR or
refactored out — do not paper over it by pulling in extra commits.

### Building on macOS

Use the dev shell:

```bash
nix develop
cd src-tauri && cargo test
```

The flake gates its WebKitGTK/GTK/GStreamer surface to Linux (our `feat/nix-darwin`,
merged upstream as #69), so `nix develop` on darwin gives you clang plus the pinned
rust/node/pnpm.

**Outside** the dev shell, a bare macOS shell picks up nix's `cc` — which is **GCC**, not
clang — and the build dies twice over: `ld: library not found for -liconv` with no SDK on
the search path, then `mac-notification-sys` and `libsqlite3-sys` failing because GCC
can't compile their Objective-C. If you must build outside the shell, point it at the
system toolchain:

```bash
export SDKROOT="$(xcrun --show-sdk-path)"
export CC=/usr/bin/clang CXX=/usr/bin/clang++
export RUSTFLAGS="-C linker=/usr/bin/clang"
cd src-tauri && cargo test
```

Note these are *different toolchains* — the dev shell pins its own rust, so switching
between the two rebuilds the whole dependency graph.

Building on macOS also leaves `src-tauri/gen/schemas/macOS-schema.json` dirty: it is a
tracked generated file, and upstream regenerates only the desktop/linux/acl schemas
because upstream builds on Linux. Discard it (`git checkout --`) unless you specifically
intend to carry a regenerated macOS schema — it is not part of any change here.

Upstream notes, verified 2026-08-10:

- Upstream **merge-commits** PRs. It squash-merged through 2026-08-10, but #69, #70 and
  #71 (ours) and every PR since landed as merge commits that keep the branch SHAs.
  Re-checked 2026-10-13 (#119 landed as merge commit `331adcb`).
- There is no `CONTRIBUTING.md`, no CLA, and no DCO/`Signed-off-by` requirement.
- Upstream's README asks each PR to bump the version in `package.json`,
  `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` together. The fork no longer
  carries a version bump of its own (retired 2026-08-20 — see PATCHES.md), so
  `integration` just takes upstream's number. If a maintainer wants a bump on a PR, add
  it on that branch with the `version-bump` skill.

## The sync loop

The `fork-sync` Claude Code skill (`.claude/skills/fork-sync/`) runs this loop end to end.
Before rewriting anything, it reports what upstream's new commits do to each patch.
Run its `preview.sh` on its own for a read-only replay of the stack onto the new upstream.

```bash
# Recovery point that survives gc
git tag sync/$(date +%Y-%m-%d) integration

# Refresh main
git switch main
git fetch upstream
git reset --hard upstream/main
git push --force-with-lease origin main

# Rebase each live branch
git switch fix/<topic>
git rebase upstream/main
git push --force-with-lease

git switch integration
git rebase upstream/main
git push --force-with-lease
```

`rerere` is enabled, so conflicts resolved once replay automatically on later rebases.

### Check that the rebuild kept the content

A rebase can leave a commit's *message* intact while its diff shrinks to nothing —
already-applied hunks get dropped silently, and nothing warns you. That is how
`fix(pnpm)` reached 2026-08-31 still describing a `pnpm-workspace.yaml` that had not
existed on `integration` since the 2026-08-20 rebuild. Diff the rebuilt stack against the
pre-rebuild state and read the file list, not just the commit subjects:

```bash
git diff sync/<previous-date> integration --stat
```

Everything upstream changed shows up, so scan for the reverse: files a carried or
upstream-bound commit is *supposed* to touch that are missing. A quicker per-commit
check is `git show <sha> --stat` — a commit whose message promises three files and whose
stat shows one has been gutted.

If `rerere` replays a resolution recorded in a different context, check the result before
continuing: a resolution recorded while rebasing `integration` has the whole stack
applied, and replaying it onto a standalone PR branch can drag in text from a commit that
branch does not carry. And if you resolve a conflict wrongly and then amend, `rerere` has
already stored the bad resolution — fix the postimage in `.git/rr-cache/<hash>/` or the
next rebase silently replays the bug.

Never use bare `--force`. `--force-with-lease` refuses to overwrite work you haven't seen.

## When upstream merges one of our branches

Upstream now merges with merge commits, so if `integration` carries the branch commits
with the SHAs that were merged, a plain `git rebase upstream/main` drops them on its own.
That only holds when nothing below them was rewritten. If the SHAs differ (a squash, or a
PR branch rebased separately from `integration`), the rebase would replay commits already
in `upstream/main` and conflict with itself, so skip past them explicitly using the
boundary SHA recorded in [PATCHES.md](PATCHES.md):

```bash
git fetch upstream
git rebase --onto upstream/main <boundary-sha> integration
```

where `<boundary-sha>` is the last commit of the block that just landed upstream. Then
update the table in [PATCHES.md](PATCHES.md).

## During review

Push review fixes as **new commits**. Do not force-push mid-review unless a maintainer
asks for a rebase — force-pushing marks GitHub's inline review comments as outdated and
collapses the threads. Upstream merge-commits now, so review fixes land in its history as
they are: give them real subjects rather than `fixup!` ones, or ask the maintainer to
squash.

## Recovery points

| Ref | What it pins |
| --- | --- |
| `backup/pre-migration-main` | The fork's `main` as it stood before the 2026-08-10 migration (`1ee9ea4`) |
| `backup/pre-migration-stash-0` | The WIP stash that sat on `feature/search-implementation` |
| `archive/beta` | The `beta` branch at `4dc1ae0` |
| `archive/feature-search-implementation` | That branch at `ef2fbc5` |
| `archive/feature-video-embed` | That branch at `36e7799` |
| `archive/pr-msc2530-caption` | `pr/msc2530-caption` at `ecd733a` — landed upstream as #26 |
| `archive/pr-nix-package` | `pr/nix-package` at `2127d9f` — landed upstream as #25 |
| `archive/feat-nix-package` | `feat/nix-package` at `5feb273` — superseded by the above |
| `archive/nix-darwin-package` | `nix-darwin-package` at `24639ca` — its one unmerged commit moved to `feat/nix-darwin`, which landed upstream as #69 |

All of these are pushed to `origin`. The `backup/*` refs must not be deleted until the
migration is confirmed good in day-to-day use.

## Local git configuration

Set globally during the migration:

```bash
git config --global rerere.enabled true       # replay previously-resolved conflicts
git config --global rerere.autoUpdate true
git config --global rebase.updateRefs true    # keep dependent branches in sync
git config --global rebase.autosquash true    # honour fixup! commits
```

Repo-level:

```bash
git config branch.main.pushRemote origin
git config push.default current
```
