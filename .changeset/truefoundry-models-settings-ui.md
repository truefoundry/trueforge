---
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

In TrueFoundry mode, Settings > Models lets an admin choose which gateway models TrueForge may use. `+ Add Models` opens an account and model picker, and each row has a remove button with a confirmation. Selected models the gateway no longer lists show "Unavailable in TrueFoundry" and can still be removed. Auto is configured on the same provider-grouped rows, with the Use-in-Auto switch and tier columns. When no allow-list is stored, every gateway model stays reachable and Auto can be turned on from that full catalog.
