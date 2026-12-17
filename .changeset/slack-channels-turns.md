---
'@truefoundry/trueforge': patch
---

Slack channels start agent turns: an @mention or direct message runs the bound agent in a new session subscribed to the Slack thread, and replies in a thread the session is subscribed to continue it. A new message cancels the session's running turn.
