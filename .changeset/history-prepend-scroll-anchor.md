---
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Keep the visible chat message in place when older history is prepended in a virtualized thread, including after those rows are measured. Stop that restore when the user scrolls or the session changes.
