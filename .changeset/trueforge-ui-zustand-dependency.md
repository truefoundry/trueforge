---
'@truefoundry/trueforge-ui': patch
---

Declare `zustand` ^5.0.14 as a dependency. Without it, a plain `npm install` could hoist zustand 4 (pulled in by the `@openuidev` peers) and break the consumer's build because `@assistant-ui/core` imports `useShallow` from zustand 5.
