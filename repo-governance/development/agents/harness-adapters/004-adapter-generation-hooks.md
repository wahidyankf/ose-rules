---
description: >-
  States when machine-local agent adapters are generated without being asked, how long that may take, and why a failure
  never blocks.
when_to_use: >-
  Use when changing a Git hook, an install step, or a session-start hook that generates adapters, or when adapters are
  missing or stale on a machine.
---

# Adapter Generation Hooks

One tracked script runs `harness adapters generate --local`, which writes only the machine-local families, and every
hook calls that script rather than the generator.

## The Script's Contract

- It exits `0` always. A failed, refused, or slow run prints one warning to stderr with the command to run by hand.
- It does nothing when `CI` is set, because no harness runs there.
- It holds exactly one resource boundary: none of its own inside one, and the tier for a writer outside it.
- It waits at most 60 seconds for admission and generation together, then sends `TERM` and waits at most 15 more. It
  kills nothing outright, which would strand a lease or a process.

A generation hook never fails or stalls the Git operation, install, or session that runs it: stale adapters are a
nuisance, a blocked checkout is lost work.

## Where It Runs

| Moment                | Binding                                                                           |
| --------------------- | --------------------------------------------------------------------------------- |
| after a merge         | the `post-merge` Git hook                                                         |
| after a branch change | the `post-checkout` Git hook, when Git passes `1` as its third argument           |
| dependency install    | the install lifecycle, such as npm's `prepare`                                    |
| session start         | each harness whose hook the repository already tracks or its vendor documents     |
| a new worktree        | its first install, per [Checkout Bootstrap](../../workflow/checkout-bootstrap.md) |

Bind only a hook mechanism the harness documents or the repository already tracks, and record what is not proven: a
harness may require trust before it runs a project hook, and may read its agent list before the hook ends, so a new
adapter first appears in the next session.

## Revisions Without the Script

A Git hook can run on a revision made before the script existed, as when a worktree is added for an older revision, by a
person or by a release script. Each Git hook runs the script only when the file exists, and otherwise succeeds with no
output.

## Rebasing Pulls

A `git pull --rebase` with no local commit fast-forwards and runs `post-merge`. With diverged commits it checks out the
upstream commit, which runs `post-checkout`, before it replays the local ones, and runs no `post-merge`. Run the script
afterwards when a replayed commit changes an agent or its profile.

## Observations

Followed: a hook with the generator deferred, failing, or stuck still lets its caller succeed with one warning.
Violated: a checkout or session fails, prints more than that warning, or waits past the bound.

## Enforcement

A test drives the script with stub programs through each refusal and every declared binding, and adds a real worktree of
a revision without the script, in the repository's pull-request gate. Whether an installed harness runs its hook is
unenforced by decision: only a live session shows it.
