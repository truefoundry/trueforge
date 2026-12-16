---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Redesign the Auto model routing picker as a centered modal with a provider pane on the left and that provider's models on the right. Each model's tier coverage (Basic, Standard, Advanced, Frontier) now shows as a green check or a muted dash instead of the slider, on both the picker and the saved-models card. The picker's footer shows the selection count alongside what still blocks saving (too few models, an uncovered tier, or a flagged model), and its Save commits the chosen list via the API; closing the modal any other way discards the edits.

Redesign the Auto model routing settings screen: a header carries the title, the on/off switch, a short explanation, and an "Add Models" button, and the chosen models are listed below in a per-provider accordion where each row shows its tier coverage and a trash button that removes it and saves immediately. Flipping the switch on opens the picker, whose Save turns Auto on together with the chosen list.

Bring Auto model routing to the standalone Models settings. When the capability is enabled, a header carries the Auto switch, and the configured providers become accordion cards whose model rows gain a "Use in Auto" switch and per-tier coverage. With Auto on, each toggle saves the candidate list right away (reverting with an error if the server refuses), turning on with no saved list builds the first list as a draft that a "Turn on Auto" button commits once valid, and a model can't be removed while Auto still uses it.
