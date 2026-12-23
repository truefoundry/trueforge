---
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge-assistant-ui-runtime': patch
'@truefoundry/trueforge': patch
---

Hide Add artifact and Save as artifact when the agent or chat has Artifacts turned off, when a resumed draft spec failed to load, or when a saved session has no agent to confirm the setting with. Keep Save available when a named-agent Artifacts lookup fails, and keep the last confirmed setting if a later refresh fails.

Show a static file card (name, type, download) in chat for artifacts and sandbox files without an inline preview, and a "No preview available" state in the preview panel.
