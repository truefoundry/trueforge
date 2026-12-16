---
'@truefoundry/trueforge-core': patch
---

MCP tools/list pagination now fails once a listing exceeds aggregate page, item, or byte caps instead of walking fresh cursors indefinitely. The byte cap counts each full response, including fields such as `_meta` that the harness does not keep.
