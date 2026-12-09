---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Replace the composer's attach button and Tools pill with a single plus (+) menu offering Add Files or photos, Connectors (with the built-in TrueForge and Web search toggles), Skills, and Environment, and show selected connectors, skills, and enabled built-in tools as chips beside it. The New Agent composer uses the same plus button. When Add Files is the only action, the build-agent composer shows a paperclip that opens the file picker directly instead of a menu. Compact layouts open the menu as a bottom sheet with drill-down sections. Arrow keys stay inside the nested composer panels, and the environment picker refetches each time it opens.
