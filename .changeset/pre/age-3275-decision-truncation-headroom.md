---
'@truefoundry/trueforge-core': patch
---

Budget the decision model's input at 60% of its context window, and fix middle truncation of very small budgets, so routing no longer sends requests that exceed the decision model's context.
