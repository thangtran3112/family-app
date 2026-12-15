# Adding a new family app

Checklist for a new app under `family-app/`. It follows how `ai-trading/` and `expense-tax-management/` are wired today.

1. **Top-level directory.** Create `family-app/<app>/` with the app's own code and tests. Do not nest it inside another package.
2. **Package AGENTS.md.** Write `<app>/AGENTS.md`: scope, the few rules every session needs, and pointers to the app's rule files. Shared text stays out of it; it lives in the root `.claude/rules/` (`shared-infrastructure.md`, `tailscale.md`, `laptop-access.md`).
3. **Package rules.** Put the app's own rules in `<app>/.claude/rules/*.md`, one topic per file. Add `paths:` (globs relative to `<app>/`) only when a rule covers a subtree. A rule that every session needs takes no `paths:`.
4. **OpenCode wiring.** Write `<app>/opencode.json` with `"instructions": ["AGENTS.md", ".claude/rules/*.md"]`, plus any app-specific glob (`expense-tax-management` keeps `.opencode/rules/*.rules`). Without the glob, OpenCode does not load the rule files. The root `opencode.json` already lists the root rules.
5. **Root table.** Add a row to the "Package rules" table in the root `AGENTS.md`: the path, what it is, and `<app>/AGENTS.md`.
6. **Deploy artifacts.** Put deployment artifacts (compose files, deploy script, tests) in `infrastructure/apps/<app>/`. That directory belongs to `<app>` for release scoping and delivery. The shared roots under `infrastructure/` belong to the infrastructure plans.
7. **Release workflow.** Add `.github/workflows/<app>-deploy.yml` that fires on a push to `main` with a `paths:` filter on the app's own directories, the way `expense-tax-deploy.yml` and `ai-trading-deploy.yml` do. A release to `main` carries only the owning app's paths.
8. **CI.** GitHub Actions stays deployment-only: no test job unless the owner decides otherwise (root "Conserve GitHub Actions minutes"). The app's gates are local and listed in its verification rule.
9. **Secrets.** Create the app's profile in Firestore `family-config` as the target `<app>/<profile>` (stored at `apps/<app>/profiles/<profile>`). Link shared values with `link`; do not copy them. Read and write only through `common/config/family_config.py`.
10. **Shared infrastructure.** Use the shared Cloudflare token `shared/cloudflare`. Touch only your own app's containers, images, and volumes on the shared VPS. Prefix GCP commands with `CLOUDSDK_ACTIVE_CONFIG_NAME=personal`. The full rules are in `shared-infrastructure.md`.
11. **Delivery.** Delivery authorization is per package. Write the app's own delivery rule in its `git-and-delivery` file or equivalent. Never apply another app's branch, release, or deploy policy to it (root "Package rules").
12. **Decisions.** Record structural decisions as ADRs in `<app>/decisions/adr/`, with the changelog and index beside them, as `ai-trading/` and `expense-tax-management/` do.
13. **Verify.** From the app directory, run `claude -p --model haiku` with a paths-only prompt and confirm the app's `AGENTS.md` and rule files are listed. Restart OpenCode after you change any config or rule file.
