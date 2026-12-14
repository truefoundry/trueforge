---
'@truefoundry/trueforge': patch
---

Sandbox venv creation no longer bootstraps pip on the host; pip is installed inside the sandbox so venv startup code cannot run outside SRT.
