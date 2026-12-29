---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

In turns started from a channel message, tools that need approval are denied automatically instead of pausing the turn, since a channel cannot show an approval request. Tools already allowed for the session still run. Turns started from the UI, the API, or a schedule ask for approval as before.
