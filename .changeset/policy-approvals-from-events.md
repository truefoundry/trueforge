---
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Tool calls covered by an approval policy now clear from their own user.tool_approval events instead of the client matching the policy against pending calls. A call that already has a result is no longer shown as waiting for approval.
