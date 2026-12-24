---
'@truefoundry/trueforge-ui': patch
'@truefoundry/trueforge': patch
---

Render the chat shell after auth without waiting on models or capabilities. New Chat send stays blocked until those capability defaults land on the draft, including saved-agent edits, a failed Auto marker write, and host-seeded capabilities.
