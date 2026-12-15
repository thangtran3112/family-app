# expense-tax git and verification

The worktree, `feature/toby` and pull request rules that every package shares are in the root `AGENTS.md`. They are not repeated here.

## Git Safety

- Unit/quality check must succeed before merge.
- GitHub Actions runs no expense-tax test job (`expense-tax-ci.yml` removed 2026-10-31; ADR-0013 in `ai-trading/decisions/adr/`). The quality check is a local gate: `pnpm ci:lint`, `pnpm ci:typecheck`, `pnpm ci:test`, `pnpm ci:build`, `pnpm contracts:check`. Run it before you push and report the result.
- Integration (`pnpm verify:phase-0n` with the `PHASE_*_INTEGRATION` gates, Docker PostgreSQL) is a local, advisory gate. Report it when red.
- GitHub CLI merge is authorized after the local quality check has passed and been reported, the PR is mergeable, squash merge is enabled, and the branch includes current `origin/dev`; use squash merge. If GitHub still blocks the PR on the removed `Contracts, services, workers, frontends` status check (a `dev` ruleset setting), do not bypass it: tell the owner.
- After a squash merge, cut the next task's worktree branch from the new `origin/dev` tip. Never force-push `dev` or `main`, and never reset or push the owner's `feature/toby`.
- Never bypass branch protection.
- `main` remains outside the development flow until a later release phase.
- Personal repository standing approval: agents may push `feature/*` branches, open pull requests to `dev`, and squash-merge them into `origin/dev` without execution-time confirmation once the merge conditions above hold.
- Conserve GitHub Actions minutes: stack commits locally, push only after local verification, and open exactly one pull request per phase; avoid extra pushes to an open pull request unless the change needs it.
- Every other remote write still needs explicit execution-time confirmation immediately before the command: anything targeting `main`, workflow dispatch, ruleset or default-branch changes, and any force-push.
- Preserve unrelated worktree changes, especially `plans/mockups/**`; stage exact paths only.
- Never inspect, print, commit, or expose secrets.
- Inspect status and diff before editing; never revert unrelated changes.

## Verification

- Report commands and exact outcomes.
- Do not run `opencode debug config`; resolved output may expose provider secrets.
- Restart opencode after project config/agent/rule changes.
