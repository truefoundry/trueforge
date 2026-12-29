---
'@truefoundry/trueforge-core': patch
---

Enable Anthropic thinking `drop_block` prefix mismatch behavior for direct `anthropic` and TrueFoundry Claude requests so mid-session instruction or tool edits do not fail on replayed thinking block signatures.
