---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Render closed `mermaid` code blocks in chat markdown as diagrams headed by the chart's own title (or chart type), with light/dark themes, zoom (25%–600%) from the bottom-right corner, source/preview toggle, copy, SVG download, and maximize. While a mermaid block is still streaming it stays as highlighted code. In dark mode, diagrams use a single grey (`#343439`) for every entity across all chart types (flowchart, Gantt, pie, gitGraph, sequence, state, and others), inline `classDef`/`style`/`linkStyle` colours from model output are rewritten to that grey, and diagrams are centred in the markdown preview.
