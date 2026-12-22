---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

The exec approval prompt now judges only the pending shell command. Earlier commands stay in the input so a later run of a script can still be classified, but they no longer cause a later read such as `ls` to ask for approval.
