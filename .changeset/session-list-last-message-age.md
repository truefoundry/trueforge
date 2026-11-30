---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

Session `last_turn_details.state` now includes `completed_at` for finished turns. The Chat History hover shows a session's age from it, so renames and other session edits no longer make old chats look recent.
