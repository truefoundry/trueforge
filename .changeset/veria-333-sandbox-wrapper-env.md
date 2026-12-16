---
'@truefoundry/trueforge': patch
---

Local sandbox commands drop caller-supplied loader and shell startup env vars (LD_*, DYLD_*, BASH_ENV, ENV, SHELLOPTS, PS4) before the SRT wrapper starts.
