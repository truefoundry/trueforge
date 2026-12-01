---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge-assistant-ui-runtime": patch
"@truefoundry/trueforge": patch
---

Keep one account's session data from showing up after the host swaps servers. Late session create/update and history responses are no longer cached under the replacement server, and a mounted thread no longer keeps the previous server's transcript or shares its in-flight loads.
