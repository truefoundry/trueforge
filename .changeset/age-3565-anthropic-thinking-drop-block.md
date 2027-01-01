---
'@truefoundry/trueforge-core': patch
---

Send Anthropic thinking `drop_block` prefix mismatch behavior on TrueFoundry gateway requests so mid-session instruction or tool edits do not fail on replayed thinking block signatures; the gateway strips it for unsupported models.
