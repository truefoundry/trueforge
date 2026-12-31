---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

`push_artifact` tells the Agent to pull an artifact first unless it pulled or pushed it in the last 3 turns, then reapply only its own edits, so an update does not overwrite changes other users saved.
