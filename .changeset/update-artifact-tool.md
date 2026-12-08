---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
---

Add the `update_artifact` tool to rename an artifact, returning it like the update artifact API. `push_artifact` now takes a file or directory `path` (`entry_point` is optional for a single file) and no longer returns a URL. The artifacts instructions tell the Agent to push and pull files meant for the user without being asked.
