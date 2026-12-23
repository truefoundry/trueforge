---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

`push_artifact` tells the Agent to pull an artifact first when it has not pulled or pushed it in the last 10 minutes, so an update does not overwrite changes other users saved.
