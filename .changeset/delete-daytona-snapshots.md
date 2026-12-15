---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Delete a sandbox environment's Daytona snapshots when the environment is deleted, and delete the replaced snapshot when a rebuilt version becomes active, so leftovers no longer fill the Daytona snapshot quota. Snapshots that another active environment still uses are kept, and a failed snapshot delete is logged without failing the request. The Daytona API key needs the `delete:snapshots` scope.
