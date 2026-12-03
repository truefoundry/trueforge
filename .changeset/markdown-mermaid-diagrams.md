---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Render closed `mermaid` fenced blocks in chat markdown as interactive diagrams rendered directly with mermaid: copy source, switch source/preview, maximize/minimize, download SVG, zoom (25–400%) with fit-to-screen and reset, drag/pinch panning, and Ctrl/Cmd+wheel zoom that leaves plain chat scrolling untouched. While a mermaid fence is still streaming, keep syntax-highlighted code so incomplete charts do not fail parse. Dark mode retints diagrams from the theme tokens; light mode keeps mermaid's default theme.
