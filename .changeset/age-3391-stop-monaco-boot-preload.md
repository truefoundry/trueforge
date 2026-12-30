---
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Stop preloading `monaco-editor` during `TrueForgeUIShell` boot so the ~4 MiB Monaco chunk loads only when an editor actually mounts.
