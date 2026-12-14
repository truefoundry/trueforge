---
'@truefoundry/trueforge-core': patch
---

MCP tools/list pagination now fails once a listing exceeds aggregate page, item, or byte caps instead of walking fresh cursors indefinitely.
