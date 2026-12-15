# ai-trading Agent Rules

Applies to work under `ai-trading/`. Paths below are relative to the repository root, not to this directory.

## Scope

- ai-trading is a private family Trading Hub. Release 1 runs four upstream apps: TradingAgents, ai-hedge-fund, Vibe-Trading, and MiroFish. Family Vibe changes are replayed in its wrapper, never committed to the upstream submodule (see "Upstream Apps"). Each is now a user-controllable app group at runtime (`/settings` on the hub — see `infrastructure/apps/ai-trading/README.md`'s "App Controls (Settings)"), not a fixed always-on/opt-in split; a family member's on/off choice persists across deploys. At the deploy level, MiroFish's Firestore credentials are still only rendered/staged when an operator opts in (`activate_mirofish=true` on a deploy dispatch, plus its own Firestore profile — see "Secrets and Environment Values"); once staged, later deploys keep that staging state (`keep`) and Settings can start/stop it like the other three. Release 2 adds our own Family Desk.
- Tracker: `plans/STATUS.md`. Detailed designs and plans: `plans/subplans/`. Scratch: `temp/` (gitignored).
- Structural decisions and changelogs live in `ai-trading/decisions/`: ADRs under `decisions/adr/ADR-XXXX-*.md`, the changelog at `decisions/changelog/CHANGELOG.md`, with the index in `decisions/README.md`. `plans/` holds future-phase plans only; every finished decision lands in `decisions/`, not in `plans/`.
- Two lanes run in parallel: the open-source lane (the hub, the four upstream apps, their wrapper images, deploy, pins, sync skills) and the Family Desk lane (the Desk's design, Paper mockups, plan, and code: `plans/subplans/02*.md` and `packages/family-desk/`). Follow the Desk plan for anything about the Desk, including hostnames, and do not edit the other lane's files. `plans/STATUS.md` and this file are shared: keep edits small and additive, and merge `origin/dev` before pushing. Each lane has its own handoffs in `plans/handoffs/`: read the newest `*trading-hub*` file for the open-source lane and the newest `*desk*` file for the Desk lane.

## Our Code (owner, 2026-10-10)

- `packages/family-desk/` is the Family Desk, our own code (Desk lane), not a submodule: `contracts/` (Zod strategy specs, fixtures, templates), `backend/` (Python), and `frontend/` (from Desk Phase 4).
- Packages under `packages/` never import from each other. Code that two or more ai-trading packages share (data-provider clients such as Alpaca and IBKR, a shared database schema, shared types) lives in `ai-trading/common/`.
- External data sources live in `ai-trading/common` behind the provider registry (02j); callers use `ai_trading_common.registry.DataSources` and never import `ai_trading_common.providers` directly.
- Code adapted from an upstream app (ai-hedge-fund, Vibe-Trading, TradingAgents) is copied in with an attribution header and listed in the receiving package's `THIRD_PARTY_NOTICES.md`. Never copy from MiroFish (AGPL-3.0).

## Topical rules

Each topic has its own file in `.claude/rules/`. Claude Code loads them natively (path-scoped files when matching files are read); OpenCode loads them through `opencode.json`.

- Hostnames: `.claude/rules/hostnames.md`.
- Secrets and environment values: `.claude/rules/secrets-and-env.md`. The shared Firestore and secret rules are in the root `.claude/rules/shared-infrastructure.md`.
- Infrastructure and deploy artifacts: `.claude/rules/infrastructure.md`.
- Upstream apps (submodules, OpenAI-only and fork rules): `.claude/rules/upstream-apps.md`. The Vibe wrapper overlay: `.claude/rules/upstream-wrappers.md`, loaded for the wrapper paths.
- Verification gates: `.claude/rules/verification.md`.
- Git and delivery, including the standing delivery authorization: `.claude/rules/git-and-delivery.md`.
- Family Desk Practice: `.claude/rules/family-desk-practice.md`, loaded for `packages/family-desk/`.
- Tailscale: the root `.claude/rules/tailscale.md` applies here. Its skills are `manage-family-tailscale` and `manage-cloudflare-tunnel`.
- Cloudflare API token: one shared token. See `shared-infrastructure.md`, "Cloudflare API Token".
