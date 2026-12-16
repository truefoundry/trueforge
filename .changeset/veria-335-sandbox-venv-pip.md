---
'@truefoundry/trueforge': patch
---

Sandbox venv creation no longer bootstraps pip on the host; pip is installed inside the sandbox so venv startup code cannot run outside SRT. ensureVenv re-runs ensurepip when `.venv/bin/pip` is missing, and uses `ensurepip --default-pip` so the unversioned `pip` launcher exists for the pydantic install step.
