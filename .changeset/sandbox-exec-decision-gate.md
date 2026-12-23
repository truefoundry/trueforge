---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Shell commands are classified before they run. A decision model sees the thread's earlier `exec` calls and judges only the pending command. A later read such as `ls` is not sent for approval just because an earlier command was dangerous. A command that is not clearly safe, or is compound or otherwise hard to bind to the file it will run, raises the normal approval card instead of running. A denied command returns an error tool result. Tuned with `EXEC_APPROVAL_MIN_CONFIDENCE`. Tenants with no decision model configured keep running `exec` ungated.
