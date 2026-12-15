---
paths:
  - "deploy/upstream/**"
  - "packages/vibe-trading/**"
  - "deploy/ci/smoke-test.sh"
  - "deploy/ci/test-vibe-overlay.sh"
---

# ai-trading Vibe wrapper rules

- Vibe's wrapper applies the family overlay before installing its hash-pinned Python dependencies and building the frontend, then installs hash-pinned Anthropic additions. Provider smoke must construct the actual native adapter offline; a 200 liveness response alone does not prove optional providers are installed.
