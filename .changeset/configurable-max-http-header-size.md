---
"@truefoundry/trueforge": patch
---

Make incoming HTTP request header size configurable via `MAX_HTTP_HEADER_SIZE_BYTES`, passed to the Node HTTP(S) server `maxHeaderSize` option. When unset, Node's own limit applies (16 KB unless `--max-http-header-size` is set).
