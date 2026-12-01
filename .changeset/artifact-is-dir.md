---
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-sdk": patch
---

Artifacts returned by the artifact list, get and update APIs and the session artifact list API now include `is_dir`: true when the latest version has more than one file or nested directories.
