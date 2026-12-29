---
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Show turns that start while a chat or session detail is already open, such as a Slack reply, without a manual reload. An open chat also reloads a turn whose status changed elsewhere (approved in another tab, or its stream dropped), and the session detail page no longer restarts a running turn's live stream on every poll or waits on a stream that already ended.
