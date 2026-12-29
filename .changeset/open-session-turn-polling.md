---
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Show turns that start while a session detail is already open, such as a channel reply, without a manual reload. The session detail page also no longer restarts a running turn's live stream on every poll, and reloads at once when a turn finished before its stream could be joined.
