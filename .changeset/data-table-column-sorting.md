---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Add column sorting to the Artifacts, Environments, Schedules, and Agents list tables through a shared `DataTable` built on TanStack Table. Clicking a sortable header cycles ascending, descending, then unsorted, reordering only the rows already loaded on the current page.
