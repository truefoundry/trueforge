---
"@truefoundry/trueforge-assistant-ui-runtime": patch
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Upgrade `@assistant-ui/react` (`0.16.1`), `@assistant-ui/core` (`0.3.48`), `@assistant-ui/store` (`0.3.27`), and `@assistant-ui/tap` (`0.9.30`), migrate nullary `aui` scope calls to the property API, and adopt built-in runtime/UI contracts (`MessageNotSentError`, `hasEarlier`/`onLoadEarlier`, `onRefetchThread`, `storeKey`, selector-scoped extras, memoized `groupBy`, and provider-scoped composer busy failure handling).
