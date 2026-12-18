---
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge': patch
---

Add Delete to the Artifacts page row menu, shown to artifact managers. It asks for confirmation, then removes the artifact and its files. `ArtifactServer` gains `deleteArtifact`.

Artifact preview, folder list and deep-link errors now show the API's own message instead of fixed access and not-found copy.
