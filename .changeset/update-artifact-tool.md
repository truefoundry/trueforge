---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge": patch
---

Add the `update_artifact` tool to rename an artifact, returning it like the update artifact API. `push_artifact` now takes a file or directory `path` (`entry_point` is optional for a single file) and no longer returns a URL. The artifacts instructions tell the Agent to pull earlier work before editing it and to push files only when the user asks to save, share or change them, in any words. A push path containing a symlink is rejected.
