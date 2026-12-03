---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Render closed `mermaid` fenced blocks in chat markdown as diagrams via rehype-mermaid: copy source, switch source/preview, maximize/minimize, and download SVG. While a mermaid fence is still streaming, keep syntax-highlighted code so incomplete charts do not fail parse. Diagram source is sanitized before rendering — YAML frontmatter, init directives, click links, and HTML sinks are stripped so a diagram cannot inject CSS or re-enable HTML labels. Dark mode retints diagrams from the theme tokens; light mode keeps mermaid's default theme.
