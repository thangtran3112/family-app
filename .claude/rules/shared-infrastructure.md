# Shared infrastructure rules

Applies to every family-app package: the shared VPS, Firestore `family-config`, the Cloudflare token, GCP and infrastructure as code. The root `AGENTS.md` "Everywhere" section carries the baseline. This file holds the full rules; package rule files point here instead of repeating them.

## Shared VPS

- One shared VPS: touch only your own app's containers, images, and volumes; never run a global `docker system prune`.
- The VPS is shared with the expense stack. Touch only your own app's containers, images, and volumes; never run a global `docker system prune` or remove images you did not build.

## Firestore family-config

- All secrets and env values live in Firestore `family-config`, read and written only through `common/config/family_config.py`. No `.env` or key files in the repo.
- Single source for all family-app env and secrets: Firestore `family-config` (`tobytran-portfolio`): `shared/*` reused values, `apps/<app>/profiles/<profile>` app env; access only via `common/config/family_config.py`.
- Every family-app secret and environment value lives in one Firestore database, `family-config` (project `tobytran-portfolio`), shared with every family-app app. Full schema and CLI reference: `common/config/README.md`.
- Read and write it only with `common/config/family_config.py` (`run`, `render`, `get`, `keys`, `ls`, `set`, `unset`, `link`, `import`, `describe`, `with-file`). Every target is `shared/<group>` or `<app>/<profile>`; `run`/`render` only accept `<app>/<profile>` targets, never a bare `shared/<group>`.
- Laptop and VPS mirror: both load env at runtime through that CLI; no env/key files in the repo; GitHub keeps CI copies only, refreshed from Firestore.
- Never print, log, or commit secret values. Variable, target, and profile names are fine.

## Cloudflare API Token

- One shared Cloudflare token (`shared/cloudflare`): never create another.
- Use the single shared token `shared/cloudflare` `CLOUDFLARE_API_TOKEN` for both ai-trading and expense-tax-management. The `ai-trading/cloudflare` profile references it (same name, no copy); fetch or use it only through `common/config/family_config.py` (`get shared/cloudflare CLOUDFLARE_API_TOKEN`, or `run ai-trading/cloudflare -- <cmd>`).
- Do not create a second, narrower, or app-specific Cloudflare token.
- Permissions may only be broadened, never restricted or reduced. If a task needs more permissions, open the Cloudflare dashboard in the browser and add the permission groups to this token with the user, then update `shared/cloudflare`'s stored value if Cloudflare rotates it (`printf '%s' "$NEW_VALUE" | common/config/family_config.py set shared/cloudflare CLOUDFLARE_API_TOKEN`).

## GCP and infrastructure as code

- Infrastructure is code under `infrastructure/`; no console edits.
- Provision every resource as code through the shared `infrastructure/` tree. Never change GCP, Cloudflare, GitHub, or VPS settings by hand in a console. The one named exception is the shared Cloudflare token's own permission scope ("Cloudflare API Token" above): that token's *value* is never generated or stored by Terraform, so widening what it's allowed to do is a dashboard action taken with the user, not a console edit to a provisioned resource.
- GCP commands use `CLOUDSDK_ACTIVE_CONFIG_NAME=personal`.
- GCP commands from the operator machine must use the personal gcloud configuration: prefix them with `CLOUDSDK_ACTIVE_CONFIG_NAME=personal`. The default active configuration (`chartflow`) is a work account; never touch it.
