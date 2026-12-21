---
'@truefoundry/trueforge-core': patch
---

Tool approval policies can now only be set for a tool that is waiting on approval; a policy naming any other tool is rejected. The `mcp.initialize` event no longer repeats every stored approval policy for each server that connects, so it stays small however many policies a session holds. The policies are still saved with the turn and carried into later turns.
