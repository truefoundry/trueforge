---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Shell commands are classified before they run. A decision model sees the thread's earlier `exec` calls and the current contents of any file the pending command names, resolved against that command's working directory, and judges only that pending command. A later read such as `ls` is not sent for approval just because an earlier command was dangerous. A command that is not clearly safe, names an existing file whose contents cannot be read, or is compound or otherwise hard to bind to the file it will run, raises the normal approval card instead of running. A missing path is classified with the command rather than forcing approval. A denied command returns an error tool result. Tuned with `EXEC_APPROVAL_MIN_CONFIDENCE` and `EXEC_APPROVAL_CONTEXT_MAX_CHARS`. Tenants with no decision model configured keep running `exec` ungated.
