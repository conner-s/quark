---
name: upstream-pr
description: Open upstream PRs for features riding on integration, one PR per fix/* or feat/* branch. Inventories every branch (stacking, base, carried-file leaks, version bump, push state, existing PRs) and recovers integration commits whose branch was deleted, lets the user multi-select which to propose, then proves each stands alone on upstream/main, bumps it, writes the body, and opens the PRs on MCPlummet/quark. Use when asked to PR, propose or upstream features, fixes or branches.
---

# upstream-pr

Turns the upstream-bound blocks on `integration` into PRs on `MCPlummet/quark`, one per branch, never `integration` itself. Read [CONTRIBUTING-FORK.md](../../../CONTRIBUTING-FORK.md#before-opening-a-pr) and [PATCHES.md](../../../PATCHES.md) first: PATCHES.md's upstream-bound table holds each branch's rationale and measurements, and its *Review notes before opening PRs* section holds gates a PR must clear.

Steps 1–3 move no ref. Pushing is the user's job: step 5 hands over one push line and waits.

## 1. Inventory

```bash
git status --porcelain                  # must be empty
git fetch upstream && git fetch origin
mkdir -p <scratchpad>/upr
.claude/skills/upstream-pr/inventory.sh > <scratchpad>/upr/inventory.txt
.claude/skills/upstream-pr/orphans.sh > <scratchpad>/upr/orphans.txt
```

[inventory.sh](inventory.sh) prints one record per `fix/*` and `feat/*` branch: its own commits, whether its base is current, what it is `stacked on`, `CARRIED LEAK`s, the version on the branch, its origin state, whether it is on `integration`, the worktree holding it, any upstream PR from the fork, and its PATCHES.md row and status.

[orphans.sh](orphans.sh) covers the other direction: work on `integration` whose branch is gone, which happens when an earlier session deleted a branch after folding it in. It compares each non-carried `integration` commit with every `fix/*`, `feat/*` and `carry/*` branch, local or on origin, by the lines the commit changes (context ignored), then by subject:

- **ORPHAN**: no branch has the commit. It prints the evidence for where the commit came from: the cherry-pick source and whether that object survives, other refs (`t3/*` branches, `sync/*` tags) still holding it, branch names the reflogs of every worktree show it was made on, fork and upstream PRs containing it, a same-subject commit upstream, and its PATCHES.md mention.
- **DRIFT**: a branch has a commit with the same subject but different changed lines. The PR ships the branch's version, so this matters.
- **DELETED ON ORIGIN** and **MISSING BRANCH**: tracking refs whose branch origin no longer has, and PATCHES.md rows naming a branch that exists nowhere.

## 2. Triage

Give every branch exactly one status, with the inventory line or PATCHES.md text that decides it:

| Status | When |
| --- | --- |
| **open** | `upstream PR:` shows an OPEN PR. List it, but don't offer it |
| **landed** | `state: LANDED`, or a MERGED PR. Point at `fork-sync` for cleanup |
| **blocked** | A `CARRIED LEAK`, a `STALE STACK`, origin `BEHIND`/`DIVERGED`, a `DIRTY` worktree, missing from `integration`, or a PATCHES.md status or review note saying it isn't ready |
| **ready** | Everything else. Note the prep it needs: a rebase (`base: STALE`), a version bump, a review note to apply, a push |

A stacked branch is **ready** only as a draft: a cross-fork PR can't target a fork branch, so it opens against `main` carrying its parent's commits. It is selectable when its parent is selectable or already **open**.

**Orphans** become **recover** candidates, grouped into one feature per branch-to-be. Group commits that share a recovered branch name, a PATCHES.md row or a PR, or that form a contiguous run with one conventional-commit scope. Where the evidence is thin, make one group per commit and say so. Name each group, preferring in this order: the reflog name, the fork PR's head ref, the PATCHES.md row's branch, then `fix|feat/<scope>-<slug>` from the subject. A group with a same-subject commit or a merged PR upstream is **landed** instead: point at `fork-sync`. Recovery recreates the branch from `upstream/main` in `integration` order, using the `integration` form of each commit, which keeps its original cherry-pick trailer:

```bash
git switch -c <name> upstream/main && git cherry-pick <sha>…
```

A recovered branch then goes through step 4 like any other. It needs a PATCHES.md row (step 7), and a `-u` push.

**DRIFT** blocks the branch it names until it is explained. Read the `range-diff` it prints. A difference that PATCHES.md records as an integration-only line or a conflict resolution is fine: say so and move on. Otherwise ask the user which side is right, because the branch's version is the one that ships.

List **DELETED ON ORIGIN** and **MISSING BRANCH** under housekeeping in the readout. A missing branch whose commits show up as orphans is the same feature, so recover it under the row's name.

Triage is done when every branch and every orphan group has a status, every **ready** or **recover** candidate has its prep list, and every DRIFT is explained or put to the user.

## 3. Readout and selection

Send the readout with `send_to_user`, because the question dialog may hide earlier text:

```markdown
**Upstream-bound on integration** (upstream `<sha>`, v<version>)

| Branch | What | Commits | Status | Prep / reason |
| --- | --- | --- | --- | --- |

**Orphaned on integration** (one row per recover group, with its evidence)
**Drift** (each DRIFT, and whether PATCHES.md explains it)
**Housekeeping** (DELETED ON ORIGIN, MISSING BRANCH)
```

Then call `AskUserQuestion` with `multiSelect: true` and one option per **ready** branch and per **recover** group. The label is the branch name. The description is the PATCHES.md block name (or, for a recover group, its first subject) plus the commit count, with `stacked on <parent>: opens as a draft` or `recreates the deleted branch from integration` where it applies. The limits are 2–4 options per question and 4 questions, so group the options by kind (fixes, features, build and tooling), splitting or merging groups so each holds 2–4. Past 16 options, ask in rounds.

If a stacked branch is picked without its parent, and the parent has no open PR, add the parent and say so. Selection is done when the user has answered.

## 4. Prep each selected branch

Work in the branch's worktree from the inventory if it is clean. Otherwise run `git worktree add <scratchpad>/upr/wt/<branch> <branch>`. Recreate each selected recover group first (step 2). Recreate each selected recover group first (step 2). Do parents before their children. A branch that fails any part of this step drops out of the batch, with its output reported.

1. **Base.** On `base: STALE`, run `git rebase upstream/main`. For a stacked child, run `git rebase --onto <parent> <old parent tip> <child>` after the parent is done. The branch has no PR yet, so rewriting it costs nothing.
2. **Review notes.** Apply every PATCHES.md review note naming this branch (rewording a comment, for example) as a commit on the branch. Then `git cherry-pick -x` it onto `integration` in `/home/co/Projects/quark`, and mark it *out of order* in PATCHES.md so `fork-sync` moves it below the carried patches.
3. **Stands alone.** Run the checks from CONTRIBUTING-FORK.md on the branch alone, choosing them by the files the branch touches. Share one `CARGO_TARGET_DIR=<scratchpad>/upr/target` across branches. Run a long check with `run_in_background` and wait on it.
   - `src/`, `package.json`, the lockfile, `index.html` or `vite.config.*`: `nix develop --command bash -c 'pnpm install --frozen-lockfile && npx tsc --noEmit && pnpm test'`
   - `src-tauri/`: `nix develop --command bash -c 'pnpm install --frozen-lockfile && pnpm build && cd src-tauri && RUSTFLAGS=-Dwarnings cargo test'`. The frontend build is required: `tauri::generate_context!()` panics at compile time without `dist/`, which is gitignored, so a fresh worktree has none.
   - `flake.nix`, `flake.lock` or `nix/`: `nix build .#quark --no-link -L`

   Check that `git diff --stat upstream/main...HEAD` shows only this change's files, and for a child, its parent's too. A failure that also reproduces on bare `upstream/main` is upstream's: say so, and keep the branch.
4. **Version bump.** Upstream asks every PR to bump. Use the `version-bump` skill against upstream's current number: patch for a branch of only fixes, minor if any commit is a feature. Commit it last on the branch as `chore(release): bump version to <x.y.z>`. The bump commit never goes onto `integration`, which takes upstream's number. A stacked child takes no bump of its own while it is a draft: it bumps when its parent merges and it is rebased onto `upstream/main`. Parallel PRs all bump from the same number, so whichever merges second needs a fresh bump on rebase. Say so in its body.
5. **Title and body.** Use the `pr` skill's template, written to `<scratchpad>/upr/<branch>.md`. Draw on the commit message bodies, the PATCHES.md status (measurements, root cause) and the review notes, such as the pnpm patch's lead with `minimumReleaseAge`, or the code-block PR's share-link growth. The body speaks to upstream's maintainer, so it names only upstream things: upstream SHAs and PR numbers, files, behaviour, and hardware described generically. A stacked child's body opens with `Depends on #<parent>. Review only the last <n> commits: <subjects>.` End with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. For the title, use the subject of a single-commit branch, or one conventional-commit line summarising a longer one.

Prep is done when every surviving branch has green checks, a bump commit (or the stacked-draft exemption), and a body file.

## 5. Push, then confirm

Send with `send_to_user`: one row per PR (branch, title, base `main`, commits, bump, checks, draft or not, and the body file's full path), then a single runnable line:

```shell
git -C /home/co/Projects/quark push --force-with-lease -u origin <branch> <branch> …
```

Then ask with `AskUserQuestion`: **Pushed, open them** / **Pushed, open all as drafts** / **Stop here**. On "stop", leave the branches prepped and say what remains.

After a push answer, run `git fetch origin` and check that `origin/<branch>` equals `<branch>` for each. Any branch that doesn't match stays unopened, and you say so.

## 6. Open

Open parents before children, since a child's body needs its parent's number:

```bash
gh pr create -R MCPlummet/quark --base main --head conner-s:<branch> \
  --title "<title>" --body-file <scratchpad>/upr/<branch>.md [--draft]
```

Use `gh` here rather than the T3 `pull_request_create` tool, which only pushes and opens the thread's own branch. Then pass every new PR URL to `link_pull_requests` in one call. Remove the worktrees this skill added.

## 7. Ledger

In `/home/co/Projects/quark` on `integration`, replace each opened row's `PR not yet opened.` in PATCHES.md with ``PR [#<n>](<url>) opened <date>; bump `<sha>` (v<x.y.z>) is on the branch only.`` Give each recovered branch a new row in the upstream-bound table, with its boundary SHA on `integration` and the evidence that recovered it. Commit as `docs(fork): record upstream PRs #<n>, … in PATCHES.md`.

End with the PR links, the branches that dropped out and why, and the push line for the ledger:

```shell
git -C /home/co/Projects/quark push origin integration
```
