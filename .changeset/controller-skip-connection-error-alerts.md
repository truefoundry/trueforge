---
'@truefoundry/trueforge': patch
---

Stop alerting on control loop failures the server already reports (its 5xx responses and database connection errors); the controller still logs them and alerts on the rest.
