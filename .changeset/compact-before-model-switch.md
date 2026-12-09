---
'@truefoundry/trueforge-core': patch
---

When Auto routing switches a thread to a model whose context window cannot hold the conversation, the context is now compacted on the previous model before the switch, instead of failing the summary call on the smaller model.
