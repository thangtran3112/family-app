# expense-tax production state

## Completed Baseline

Phase 0 baseline, Phase 1A CI (retired 2026-10-31: the pipeline is deployment-only, see `plans/ROADMAP.md`), Phase 1B private production deployment/auth, Phase 1C gateway hardening, Phase 1D protected development, and Phase 3B deduplication are complete. Canonical status: `plans/PLAN.md`. Completed implementation detail remains in git history, not live planning files.

## Current Production

- Clerk production + private Cloudflare Tunnel deployed.
- Hosts: `expense.tobytran.dev`, `expense-api.tobytran.dev`, `expense-capture.tobytran.dev`, `expense-office.tobytran.dev`, `expense-foundry.tobytran.dev`.
- Clerk Frontend API: `https://clerk.tobytran.dev`.
- VPS app ports loopback-only; Tunnel connector healthy.
- Production Clerk invitations redirect to `/accept-invitation`; ticket binds signup to invited email.
- Password policy: minimum 8 characters; compromised-password rejection on; complexity rules off.
- Clerk SPF/DKIM CNAMEs verified. DMARC: `_dmarc.tobytran.dev` = `v=DMARC1; p=none; adkim=s; aspf=s`.
- Clerk user/org mappings and Foundry operator roles provisioned; signed webhook delivery/replay verified.
- Authenticated production smoke passed 13/13.
- Release 2026-10-05 (`main` `d7426e5`, expense only; ai-trading stays on `dev`) is deployed: Phases 3B, 3C, 3D-A/B/C (3D inert: `MAILBOX_FEATURE_ENABLED=false`), runtime migration Task 7 Stage A/B, and family-config runtime env (the VPS loads the production profile from Firestore at deploy time).
- Releases 2026-10-06 (#31) and 2026-10-07 (#33, `main` `0a8831b`) are deployed:
  - web session wiring: Capture/Office sessions, scopes endpoint, CORS, auto-upload, public `/privacy`;
  - first-upload fixes: App API 2s job-dispatch loop, Capture duplicate-upload guard, OCR bytes kept out of Temporal history, app-owned storage volumes.
- Expense-only releases now cherry-pick the `dev` squash commits onto `main`, because `dev` carries ai-trading changes in shared paths.
- Shared Temporal `family-temporal` is active (`/opt/family-app/temporal`); legacy Expense Temporal is stopped (`restart=no`).
- Dispatch routing advanced to generation 2 on 2026-10-06. New jobs run on the TypeScript `workflow-worker` (namespace `expense-tax`, queue `expense-tax-processing`).
- Real Capture OCR jobs completed on the TypeScript worker on 2026-10-07. Stage C is done (2026-10-07, #35/#36, `main` `f20c451`): the Python `ai-worker` is gone from code, CI, and production; a rollback cannot restore it.
- Connected mailbox (Phase 4) is live since 2026-10-08/09 (`MAILBOX_FEATURE_ENABLED=true`, `main` `be7af1e`, releases #59 #62 #64 #66 #68):
  - Gmail OAuth client "Mailbox broker (expense-mailbox.tobytran.dev)" in `expense-tax-tobytran-2026`, with the Gmail API enabled;
  - 4 Clerk M2M machines, one per audience: `app-api-mailbox`, `mailbox-broker-app`, `workflow-worker-mailbox` (to the broker), `workflow-worker-mailbox-app` (to App API);
  - the family tenant's `connected_mailbox_scan` entitlement comes from an operator override in `app.tenant_feature_overrides` (the `trial` plan keeps it off);
  - the owner's Gmail is connected (Personal), with a daily 02:00 scan schedule;
  - Gmail's per-user quota is 6,000 units per rolling minute (a full message fetch costs ~30-60), and it answers an exhausted quota with 403 `rateLimitExceeded`; the broker retries it with a 1 s doubling backoff (63 s in total);
  - one discovery page can take minutes, so the worker's `/discover` timeout is 240 s, the activity's `startToCloseTimeout` 5 min, and the broker's socket timeout 300 s;
  - a document whose OCR total is 0.00 is skipped automatically (candidate `skipped`, no OpenAI retries); the first real Gmail receipt became an expense on 2026-10-10;
  - re-run a scan on the VPS: `docker exec family-temporal temporal schedule trigger --address temporal:7233 --namespace expense-tax --schedule-id mailbox-schedule-<connectionId>`.
- Receipt OCR (Capture/Office uploads and Gmail attachments) uses OpenAI through Foundry route versions: `ocr_mode_fast` and `ocr_mode_balanced` use `gpt-5.4-mini`, `ocr_mode_accurate` uses `gpt-5.4`.
  - The worker rotates `OPENAI_API_KEY`, `OPENAI_API_KEY_1`, `OPENAI_API_KEY_2` (Firestore `shared/llm`, linked into the expense profiles) with failover; only `workflow-worker` receives them.
  - A route whose provider kind is `fake` still returns placeholder data; there is no silent fallback from OpenAI to the fake.
- Clerk production Google sign-in uses a custom OAuth client in GCP project `expense-tax-tobytran-2026` (Google Auth Platform app `Family Expense Tax`, published "In production"). Its ID/secret live in Firestore `expense-tax-management/ops` (`CLERK_GOOGLE_OAUTH_CLIENT_*`).
