---
'@truefoundry/trueforge-core': patch
---

Slack attachments and uploaded chat files are saved in the sandbox as `uploads/<id>-<name>`, so files with the same name no longer overwrite each other. `Sandbox.uploadFile` takes an `id` and a `name`, which it makes safe, and a `source`: the file's content, or a URL that the sandbox downloads.
