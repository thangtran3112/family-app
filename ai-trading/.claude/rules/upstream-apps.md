---
paths:
  - "packages/trading-agents/**"
  - "packages/ai-hedge-fund/**"
  - "packages/vibe-trading/**"
  - "packages/mirofish/**"
  - "deploy/upstream/**"
---

# ai-trading upstream apps

## Upstream Apps

- Never edit `packages/trading-agents`, `packages/ai-hedge-fund`, `packages/vibe-trading`, or `packages/mirofish` (upstream submodules). Wrapper Dockerfiles live in `deploy/upstream/`.
- `packages/vibe-trading` points at `HKUDS/Vibe-Trading`. The owner deleted the personal fork intentionally; never restore it. `deploy/upstream/vibe-trading/family-baseline.patch` and `family-sp5.patch` preserve every family change outside the submodule. Run `deploy/ci/test-vibe-overlay.sh` to prove they reconstruct the tested source tree; refresh and retest the wrapper before any future upstream pin move. After merging a changed pin or `.gitmodules`, other checkouts run `git submodule sync -- ai-trading/packages/vibe-trading` before `git submodule update`. Dependabot ignores this submodule until an overlay-aware sync can rebase the patches; use the `sync-vibe-trading` skill for deliberate updates.
- Vibe's wrapper applies the family overlay before installing its hash-pinned Python dependencies and building the frontend, then installs hash-pinned Anthropic additions. Provider smoke must construct the actual native adapter offline; a 200 liveness response alone does not prove optional providers are installed.
- Vibe uses direct OpenAI only (`LANGCHAIN_PROVIDER=openai`, `OPENAI_BASE_URL=https://api.openai.com/v1`, `OPENAI_API_KEY -> shared/llm:OPENAI_API_KEY_1`). Do not configure OpenRouter for any ai-trading app. Its startup wrapper seeds non-secret LLM settings from Firestore-injected environment values, refuses other providers/endpoints, and requires native `VIBE_TRADING_DESKTOP_SECURE_CREDENTIALS=1` so the settings API reads keys from the environment instead of upstream's misleading example file. Vibe's **materialized overlay** differs from upstream as recorded in wrapper patches; the submodule stays unmodified. Vibe's default model is `gpt-6.1-sol`, and the profile's `LANGCHAIN_REASONING_EFFORT` must be a level that model accepts (`low`, `medium`, `high`, `xhigh`; not `none` or `max`); `start-vibe.py` drops a level the configured model rejects at boot, and the Settings page only offers what the selected model accepts.
- Upstream updates for the other three apps arrive as a weekly grouped Dependabot pull request. Vibe needs a patch-preserving wrapper update before a pin change.
