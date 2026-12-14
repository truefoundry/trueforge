---
'@truefoundry/trueforge': patch
---

Security: stop forwarding `BASH_ENV`, `ENV`, `SHELLOPTS`, `BASHOPTS` and `BASH_FUNC_*` from local sandbox exec env to the host wrap shell, which allowed host code execution.
