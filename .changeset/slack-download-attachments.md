---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-ui': patch
---

Slack channels list a message's attachments, with file ids, and let the agent download those files into the sandbox with `download_attachments` when it needs a file, such as an image. The Slack app needs the `files:read` scope.

Call Slack through its own SDK (`@slack/web-api`). Reads are retried twice; posts and reactions are sent once, so a slow response cannot post twice.
