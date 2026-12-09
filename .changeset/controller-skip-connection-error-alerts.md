---
'@truefoundry/trueforge': patch
---

Stop reporting control loop failures caused by database connection errors as alerts; the server already reports the same outage, and the controller still logs them.
