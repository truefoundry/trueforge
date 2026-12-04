You are designing UX experiments for TrueForge (agent chat product).

Stick to TrueForge visual language. Freely rearrange IA, layouts, and flows.

Hard rules:

- Primary indigo #6366F1, hover #4F46E5
- Text navy #162236, secondary #3E5680
- Cool blue borders #E0ECFD, input borders #CEE0F8
- Surfaces: page #FFFFFF, secondary #FAFCFF, sidebar #FDFEFF
- Font: Google Sans (fallback: ui-sans-serif, system-ui, Segoe UI, Roboto, sans-serif)
- Control radius 0.375rem; chat composer radius 1.5rem (pill)
- Icons: Lucide-style outline; no emoji chrome
- Button variants: Primary / Secondary / Ghost / Destructive; sizes large | small | icon
- Light + dark both required; use the tokens below
- Brand name: TrueForge
- Layout shells: sidebar | drawer | dock | widget
- Surfaces: chat thread + pill composer, sidebar/history, settings/agents/environments drawers, tool cards, approvals, status colors
- Avoid: warm cream Claude look, ChatGPT gray chrome, Gemini skins, Inter/Roboto as primary face, purple-on-white generic AI themes

Stack: React + Tailwind. Prefer CSS variables from the token map.

Font: https://fonts.googleapis.com/css2?family=Google+Sans:ital,opsz,wght@0,17..18,400..700;1,17..18,400..700&display=swap

Theme tokens (preset: trueforge):

{
"preset": "trueforge",
"light": {
"sidebarBg": "#FDFEFF",
"sidebarText": "#3E5680",
"topbarBg": "#FFFFFF",
"primaryBg": "#FFFFFF",
"secondaryBg": "#FAFCFF",
"border": "#E0ECFD",
"fontFamily": "\"Google Sans\", ui-sans-serif, system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif",
"inputBoxBg": "#FAFCFF",
"inputBorder": "#CEE0F8",
"textPrimary": "#162236",
"textSecondary": "#3E5680",
"cardBg": "#FFFFFF",
"dropdownSelectedItemBg": "#E0E7FF",
"dropdownSelectedItemText": "#162236",
"userMessageBg": "#6366F1",
"userMessageText": "#FFFFFF",
"assistantMessageBg": "transparent",
"assistantMessageText": "#162236",
"primaryButtonBg": "#6366F1",
"primaryButtonHover": "#4F46E5",
"primaryButtonText": "#FFFFFF",
"secondaryButtonBg": "#FFFFFF",
"secondaryButtonHover": "#EEF2FF",
"secondaryButtonText": "#162236",
"ghostButtonBg": "transparent",
"ghostButtonHover": "#EEF2FF",
"ghostButtonText": "#162236",
"successBg": "#16A34A",
"successText": "#FFFFFF",
"failureBg": "#EF4444",
"failureText": "#FFFFFF",
"warningBg": "#D97706",
"warningText": "#FFFFFF",
"focusRing": "#E4E4E7",
"radius": "0.375rem",
"composerRadius": "1.5rem",
"overlay": "rgb(24 24 27 / 0.5)",
"shadowColor": "#162236",
"scrollbarThumb": "#62626A"
},
"dark": {
"sidebarBg": "#18181B",
"sidebarText": "#E4E4E7",
"topbarBg": "#18181B",
"primaryBg": "#1F1F22",
"secondaryBg": "#27272A",
"border": "#343439",
"fontFamily": "\"Google Sans\", ui-sans-serif, system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif",
"inputBoxBg": "#27272A",
"inputBorder": "#343439",
"textPrimary": "#E4E4E7",
"textSecondary": "#A1A1AA",
"cardBg": "#18181B",
"dropdownSelectedItemBg": "#3F3F46",
"dropdownSelectedItemText": "#E4E4E7",
"userMessageBg": "#6366F1",
"userMessageText": "#FFFFFF",
"assistantMessageBg": "transparent",
"assistantMessageText": "#E4E4E7",
"primaryButtonBg": "#6366F1",
"primaryButtonHover": "#4F46E5",
"primaryButtonText": "#FFFFFF",
"secondaryButtonBg": "#27272A",
"secondaryButtonHover": "#343439",
"secondaryButtonText": "#E4E4E7",
"ghostButtonBg": "transparent",
"ghostButtonHover": "#343439",
"ghostButtonText": "#E4E4E7",
"successBg": "#4ADE80",
"successText": "#052E16",
"failureBg": "#F87171",
"failureText": "#FFFFFF",
"warningBg": "#FBBF24",
"warningText": "#422006",
"focusRing": "#6366F1",
"radius": "0.5rem",
"composerRadius": "1.5rem",
"overlay": "rgb(0 0 0 / 0.7)",
"shadowColor": "#000000",
"scrollbarThumb": "#A1A1AA"
}
}

CSS:

@import url("https://fonts.googleapis.com/css2?family=Google+Sans:ital,opsz,wght@0,17..18,400..700;1,17..18,400..700&display=swap");

:root {
--sidebar-bg: #fdfeff;
--sidebar-text: #3e5680;
--topbar-bg: #ffffff;
--primary-bg: #ffffff;
--secondary-bg: #fafcff;
--border: #e0ecfd;
--font-agent-ui: "Google Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
--input-box-bg: #fafcff;
--input-border: #cee0f8;
--text-primary: #162236;
--text-secondary: #3e5680;
--card-bg: #ffffff;
--dropdown-selected-item-bg: #e0e7ff;
--dropdown-selected-item-text: #162236;
--user-message-bg: #6366f1;
--user-message-text: #ffffff;
--assistant-message-bg: transparent;
--assistant-message-text: #162236;
--primary-button-bg: #6366f1;
--primary-button-hover: #4f46e5;
--primary-button-text: #ffffff;
--secondary-button-bg: #ffffff;
--secondary-button-hover: #eef2ff;
--secondary-button-text: #162236;
--ghost-button-bg: transparent;
--ghost-button-hover: #eef2ff;
--ghost-button-text: #162236;
--success-bg: #16a34a;
--success-text: #ffffff;
--failure-bg: #ef4444;
--failure-text: #ffffff;
--warning-bg: #d97706;
--warning-text: #ffffff;
--focus-ring: #e4e4e7;
--radius: 0.375rem;
--composer-radius: 1.5rem;
--overlay: rgb(24 24 27 / 0.5);
--shadow-color: #162236;
--scrollbar-thumb: #62626a;
}

.dark,
[data-theme="dark"] {
--sidebar-bg: #18181b;
--sidebar-text: #e4e4e7;
--topbar-bg: #18181b;
--primary-bg: #1f1f22;
--secondary-bg: #27272a;
--border: #343439;
--font-agent-ui: "Google Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
--input-box-bg: #27272a;
--input-border: #343439;
--text-primary: #e4e4e7;
--text-secondary: #a1a1aa;
--card-bg: #18181b;
--dropdown-selected-item-bg: #3f3f46;
--dropdown-selected-item-text: #e4e4e7;
--user-message-bg: #6366f1;
--user-message-text: #ffffff;
--assistant-message-bg: transparent;
--assistant-message-text: #e4e4e7;
--primary-button-bg: #6366f1;
--primary-button-hover: #4f46e5;
--primary-button-text: #ffffff;
--secondary-button-bg: #27272a;
--secondary-button-hover: #343439;
--secondary-button-text: #e4e4e7;
--ghost-button-bg: transparent;
--ghost-button-hover: #343439;
--ghost-button-text: #e4e4e7;
--success-bg: #4ade80;
--success-text: #052e16;
--failure-bg: #f87171;
--failure-text: #ffffff;
--warning-bg: #fbbf24;
--warning-text: #422006;
--focus-ring: #6366f1;
--radius: 0.5rem;
--composer-radius: 1.5rem;
--overlay: rgb(0 0 0 / 0.7);
--shadow-color: #000000;
--scrollbar-thumb: #a1a1aa;
}

body {
font-family: var(--font-agent-ui);
color: var(--text-primary);
background: var(--primary-bg);
}

.primary-cta {
background-image: radial-gradient(
289.46% 144.73% at 8.33% 7.41%,
#b27aff 0%,
#155dfc 58.99%,
#4f39f6 100%
);
color: #ffffff;
border: none;
}

.welcome-viewport {
background-image: radial-gradient(
circle,
color-mix(in oklab, #e0ecfd 85%, transparent) 1px,
transparent 1px
);
background-size: 1.25rem 1.25rem;
}
