---
'@truefoundry/trueforge-core': patch
---

Uploaded chat files must have a single safe file name: names with a path, such as `a/b.png`, or with control, bidi or `: * ? " < > |` characters are rejected. Artifact names turn newlines and tabs into spaces instead of rejecting them, and can no longer be `.` or `..`. Slack attachments saved to the sandbox get safe names that keep non-English characters.
