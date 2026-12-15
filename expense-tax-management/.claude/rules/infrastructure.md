# expense-tax infrastructure and secrets

## Env and Secrets

The shared rules for this section are in the root `.claude/rules/shared-infrastructure.md`: the single Firestore `family-config` source, the laptop and VPS mirror, and no env or key files in the repo.

## Infrastructure Policy

- Production mutation requires explicit deployment approval.
- VPS hosts APIs, Temporal, workers, and stateful orchestration; no always-on GCP compute.
- Production GCP owns the Cloudflare Terraform WIF and state; family config lives in Firestore `family-config` (`tobytran-portfolio`); Phase 3D mailbox broker runs as a VPS container; no new GCP compute.
- Temporal database bootstrap remains an explicit operator-only Task 8; normal deploy never runs `bootstrap-temporal-db.sh`.
- Current infrastructure sources: `infrastructure/host/`, `infrastructure/apps/expense-tax/`, `infrastructure/cloudflare/expense-tax/`, `.github/workflows/expense-tax-deploy.yml`.
