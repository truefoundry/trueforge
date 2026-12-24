---
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

`/api/v1/role-assignments` no longer accepts or returns a `tenant` subject. Share with everyone in the tenant using `subject_type: user` and `subject_id: *`. Session grants keep their `tenant` subject. The artifact share dialog and its access port use the new subject.
