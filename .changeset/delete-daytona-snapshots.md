---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Delete a sandbox environment's Daytona snapshots when the environment is deleted, and delete older snapshots when a rebuilt version becomes active, so leftovers no longer fill the Daytona snapshot quota. The snapshot a rebuild replaces is kept until the next rebuild, so turns that already resolved it can still create sandboxes. A build still running when its environment is deleted is never activated, and its snapshot is deleted once it registers. Snapshots that another active environment still uses are kept, and a failed snapshot delete is logged without failing the request. The Daytona API key needs the `delete:snapshots` scope.
