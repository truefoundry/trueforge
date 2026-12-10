---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Redesign the Auto model routing picker as a centered modal with a provider pane on the left and that provider's models on the right. Each model's tier coverage (Basic, Standard, Advanced, Frontier) now shows as a green check or a muted dash instead of the slider, on both the picker and the saved-models card. Ticks are edited as a draft and only applied to the card when Save is pressed; closing the modal any other way discards them.
