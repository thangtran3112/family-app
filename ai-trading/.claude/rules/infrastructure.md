# ai-trading infrastructure

The shared rules (infrastructure as code, the shared VPS, GCP personal configuration) are in the root `.claude/rules/shared-infrastructure.md`. Tailscale is in the root `.claude/rules/tailscale.md`.

## Infrastructure

  | Path | What |
  |---|---|
  | `infrastructure/gcp/ai-trading/` | Terraform: workload identity pools, service accounts, static-hosting buckets (operator-applied); still declares the retired `ai-trading-env-bundle` Secret Manager resource and its IAM bindings, kept until an operator approves cleanup |
  | `infrastructure/cloudflare/zero-trust/` | Terraform: account-wide Zero Trust organization and the one-time-PIN login IdP (operator SSH login offers it alongside the API-managed Passkeys IdP) |
  | `infrastructure/cloudflare/ai-trading/` | Terraform: tunnel, DNS, staging Workers; no Access dependency in Release 1 |
  | `common/config/family_config.py` | Shared Firestore `family-config` CLI (all apps; not ai-trading-specific) |
  | `infrastructure/gcp/family-config/` | Firestore bootstrap and VPS reader-key install/rotation (operator-applied) |
  | `infrastructure/gcp/bootstrap-state.sh` | Terraform state bucket bootstrap |
  | `infrastructure/host/bootstrap.sh` | Host bootstrap |

- Application deployment artifacts live in two places. The production compose files, `Caddyfile`, `deploy.sh`, `health-check.sh`, MiroFish scripts, `render-env.sh` and their offline tests live in `infrastructure/apps/ai-trading/` (moved from `ai-trading/deploy/production/` and `deploy/ci/` in 0001b-1; it belongs to ai-trading for release scoping and delivery, per the root `AGENTS.md`). Build and static artifacts stay in `ai-trading/deploy/` (bake files, `upstream/`, `local/`, `ci/smoke-test.sh`, `ci/upload-*-static.sh`, `ci/check-*.sh`, `ci/test-vibe-*.sh`). The host-side staged layout is unchanged (`$APP_DIR/deploy/production/`, `config/`, `bootstrap/`).
- `deploy.sh` prunes only commit-tagged `ai-trading-*` images, and refuses to deploy below 30 GiB free.
- The only manual steps are those with no API: Anthropic and OpenAI spend limits, interactive logins, and owner-approved broadening of the shared Cloudflare token's own permission scope in the dashboard ("Cloudflare API Token" in `shared-infrastructure.md` — the token's permissions only, never DNS/Tunnel/Worker settings). Cloudflare Access onboarding requires a separate owner-approved exception and is not part of Release 1.
