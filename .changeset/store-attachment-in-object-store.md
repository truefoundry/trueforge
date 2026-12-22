---
"@truefoundry/trueforge-core": patch
"@truefoundry/trueforge-assistant-ui-runtime": patch
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
"@truefoundry/trueforge-sdk": patch
---



Store large turn attachments through the backend, preserve references across edit and rerun, and clean up session-scoped objects.
Add provider-neutral backend object-store operations with write-once S3 storage, metadata lookup, bounded reads, and single-object deletion.
Add session-scoped stored attachment reads across the agent runtime, API, SDK, and chat UI. The API returns presigned URLs for a batch of attachment ids, and the chat UI loads image previews from them.
