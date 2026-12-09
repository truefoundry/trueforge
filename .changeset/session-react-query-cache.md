---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge-assistant-ui-runtime": patch
"@truefoundry/trueforge": patch
---

Session lists, details, and history are cached through the server query client and never leak across a server swap. Send stays blocked for an unavailable model while skills and connectors load.
