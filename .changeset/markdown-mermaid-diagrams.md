---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Render closed `mermaid` fenced blocks in chat markdown as diagrams via rehype-mermaid: copy source, switch source/preview, maximize/minimize, and download SVG. While a mermaid fence is still streaming, keep syntax-highlighted code so incomplete charts do not fail parse. Dark mode retints diagrams from the theme tokens; light mode keeps mermaid's default theme.
