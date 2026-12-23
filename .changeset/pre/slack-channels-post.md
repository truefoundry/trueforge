---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-core': patch
---

Slack channels post: every turn of an agent with a Slack channel gets channel tools, including `list_destinations` and `start_thread` to start a new thread that the session then follows. The Slack app needs the `channels:read` and `groups:read` scopes to list where it can post.
