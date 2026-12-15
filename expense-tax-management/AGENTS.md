# Expense Tax Management Agent Rules

## Decisions & changelog

- Structural decisions and changelogs live in `expense-tax-management/decisions/`: ADRs under `decisions/adr/ADR-XXXX-*.md`, the changelog at `decisions/changelog/CHANGELOG.md`, with the index in `decisions/README.md`. Every durable decision lands here as an ADR; `plans/` keeps future-phase planning only (completed implementation detail stays in git history, not in live plan files). A rule or decision that changes how this package works must be recorded as an ADR, not left only in chat or a plan file.

## Architecture

- App API + Foundry: Fastify/Zod/Kysely; separate PostgreSQL ownership.
- Temporal workers: TypeScript only (`services/workflow-worker`); no direct App/Foundry DB access.
- Zod contracts canonical; generated files read-only.
- Customer resources require explicit Personal/business scope authorization; tenant role alone never grants profile access.
- Foundry rejects tenant tokens; platform authorization remains PostgreSQL-owned.
- `expense-service` and `frontend/web` transitional; leave untouched.
- Frontend mockup gates remain app-specific.

## Boundaries

- Preserve unrelated worktree changes, especially `plans/mockups/**`; stage exact paths only.
- Never inspect, print, commit, or expose secrets.
- Keep runtime and migration DB credentials separate.
- Do not edit generated contracts/clients directly.
- Use tests first for behavior changes; config-only changes need direct verification.
- Smallest correct diff.
- Production is the only environment until commercialization (no dev or staging); local runs and the VPS are both production, except that local frontends keep Clerk development keys because Clerk rejects production keys on `localhost`.

## Authorization

- Explicit Personal/business scope on every customer resource.
- Reject Foundry tenant tokens in every auth path.
- Treat graph output as navigation evidence, never authorization proof.

## Rules in this package

- Production state (completed baseline, current production): `.claude/rules/production-state.md`.
- Env, secrets and infrastructure policy: `.claude/rules/infrastructure.md`. The shared Firestore and mirror rules are in the root `.claude/rules/shared-infrastructure.md`.
- Git safety and verification: `.claude/rules/git-and-verification.md`.
- Tailscale: the root `.claude/rules/tailscale.md` applies. Its skills are `manage-family-tailscale` and `manage-cloudflare-tunnel`.
