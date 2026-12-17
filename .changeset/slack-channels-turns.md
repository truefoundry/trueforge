---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-sdk': patch
---

Slack channels start agent turns: an @mention or direct message runs the bound agent in a session per Slack thread, and replies in a thread the agent is already subscribed to continue that session. A new message cancels the thread's running turn. Sessions gain a `channel` source.
