---
"@truefoundry/trueforge-ui": patch
"@truefoundry/trueforge": patch
---

Strip YAML frontmatter from Mermaid diagram source before rendering so a diagram's `config:` block (for example `themeCSS` or `flowchart.htmlLabels`) cannot override the pinned strict rendering settings.
