# ai-trading git and delivery

The root `AGENTS.md` ("Shared Git Checkout") and the root rules hold the worktree, `feature/toby`, pull request and public-repo rules for every package. This file holds what is specific to ai-trading.

- **Checkout (owner, 2026-10-10; root `AGENTS.md`):**
  - Release branches are cut from `origin/main`; every other worktree branch is cut from `origin/dev` after `git fetch origin`.
  - Start ai-trading opencode sessions with the working directory `ai-trading/`, not the repository root. Repository-wide commands still run from the root, for example `git -C ..` and `../common/config/family_config.py`.
  - Cut each worktree branch from the latest `origin/dev` (`git fetch origin` first). The owner's `feature/toby` is his own sync branch: agents never merge into it, reset it, rebase it, or force-push it.
  - Handoffs carry only what is merged to `dev`. Never hand over a worktree, an unmerged branch, or uncommitted work.
  - Open pull requests from the task's worktree branch to `dev`, one per finished phase or meaningful batch, never per small task (root `AGENTS.md`, "Conserve GitHub Actions minutes").

- **Standing delivery authorization (personal project, 2026-10-10):** after completing each requested implementation phase, run verification/review, commit and push, create and merge its PR to `dev`, then release and deploy it immediately without asking for routine approval. Do not stop at a branch-choice menu, an unmerged PR, or a "ready to deploy" handoff. Monitor CI/deployment and verify the live result before reporting the phase complete.
- Releases to `main` carry only the completed phase's ai-trading paths (and its app-specific workflow changes when needed), on a branch from `origin/main`. The standing authorization above covers that scoped release; it replaces the old per-release approval gate. Never merge all of `dev` into `main`, which would also release unrelated expense phases.
- Deploys keep MiroFish in its current state (`MIROFISH_ACTIVATE=keep`); turn it on or off only with the `activate_mirofish` or `stop_mirofish` dispatch inputs. Upload static assets only when that phase changes them.
- Standing delivery authorization does not waive failing checks, secret-handling rules, destructive-operation safeguards, or scope boundaries. Report genuine blockers and fix them; do not request permission again for routine commits, PRs, merges, or deployment of the requested phase. It does not authorize unrelated features or paid-provider purchases.
