const uiStyleCss = `[data-vrui-mode="dark"] {
  --ui-page: #141414;
  --ui-canvas: #1a1a1a;
  --ui-surface: #1f1f1f;
  --ui-raised: #2a2a2a;
  --ui-raised-hover: color-mix(in srgb, var(--ui-raised), var(--ui-text) 6%);
  --ui-raised-focus: color-mix(in srgb, var(--ui-raised), var(--ui-text) 10%);
  --ui-selected: color-mix(in srgb, var(--ui-raised), var(--ui-text) 16%);
  --ui-text: #f2f2f2;
  --ui-ink: #f2f2f2;
  --ui-muted: #969696;
  --ui-on-ink: #141414;
  --ui-border: color-mix(in srgb, var(--ui-surface), var(--ui-text) 10%);
  --ui-hairline: color-mix(in srgb, var(--ui-surface), var(--ui-text) 8%);
  --ui-indicator: color-mix(in srgb, var(--ui-ink) 55%, transparent);
  --ui-switch-off: color-mix(in srgb, var(--ui-raised), var(--ui-text) 24%);
}

[data-vrui-mode="light"] {
  --ui-page: #eeeeee;
  --ui-canvas: #f7f7f7;
  --ui-surface: #ffffff;
  --ui-raised: #eaeaea;
  --ui-raised-hover: color-mix(in srgb, var(--ui-raised), var(--ui-text) 6%);
  --ui-raised-focus: color-mix(in srgb, var(--ui-raised), var(--ui-text) 10%);
  --ui-selected: #ffffff;
  --ui-text: #141414;
  --ui-ink: #141414;
  --ui-muted: #666666;
  --ui-on-ink: #ffffff;
  --ui-border: color-mix(in srgb, var(--ui-surface), var(--ui-text) 10%);
  --ui-hairline: color-mix(in srgb, var(--ui-surface), var(--ui-text) 8%);
  --ui-indicator: color-mix(in srgb, var(--ui-ink) 55%, transparent);
  --ui-switch-off: color-mix(in srgb, var(--ui-raised), var(--ui-text) 24%);
}

body {
  font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}

* {
  -webkit-tap-highlight-color: transparent;
}

button:focus,
input:focus,
textarea:focus,
select:focus,
a:focus,
[tabindex]:focus {
  outline: none;
}

button:focus-visible,
a:focus-visible,
[tabindex]:focus-visible {
  outline: 2px solid var(--ui-indicator);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition-duration: 0.001ms !important;
    animation-duration: 0.001ms !important;
  }
}

.vrui-icon {
  flex-shrink: 0;
}

[data-part="sidebar"],
[aria-label="Settings pages"] {
  background-color: var(--ui-page);
}

.ui-panel,
.ui-tile {
  border-radius: 8px;
  background-color: var(--ui-surface);
  border: 1px solid var(--ui-border);
}

@media (max-width: 639px) {
  [data-part="sheet"].ui-panel {
    border-bottom-left-radius: 0;
    border-bottom-right-radius: 0;
  }
}

[data-part="sheet"]:has([data-part="sheet-foot"]) {
  padding-bottom: 0;
}

@media (hover: none), (pointer: coarse) {
  .ui-sheet-primary {
    min-height: 44px;
    height: 44px;
  }
}

.ui-row {
  border-radius: 6px;
}

.ui-control {
  border-radius: 6px;
  line-height: 1;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.ui-pill {
  border-radius: 4px;
  line-height: 1;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.ui-input {
  border-radius: 6px;
  background-color: var(--ui-raised);
  border: 1px solid var(--ui-hairline);
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

input.ui-input,
select.ui-input {
  padding-block: 0;
  line-height: normal;
}

.ui-input:hover {
  background-color: var(--ui-raised-hover);
  border-color: var(--ui-border);
}

.ui-input:focus,
.ui-input:focus-within {
  border-color: var(--ui-indicator);
  box-shadow: 0 0 0 1px var(--ui-indicator);
}

label.ui-input,
.ui-input[data-search="true"],
[data-search="true"] .ui-input {
  background-color: transparent;
  border-color: var(--ui-hairline);
}

label.ui-input:hover,
.ui-input[data-search="true"]:hover,
[data-search="true"] .ui-input:hover {
  background-color: var(--ui-surface);
  border-color: var(--ui-border);
}

.ui-segmented {
  background-color: var(--ui-raised);
  border: 1px solid var(--ui-hairline);
  padding: 2px;
}

.ui-segment-active {
  background-color: var(--ui-selected);
  color: var(--ui-text);
  font-weight: 600;
  line-height: 1;
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.16);
}

.ui-switch {
  width: 36px;
  height: 20px;
  border-radius: 999px;
  padding: 3px;
  background-color: var(--ui-switch-off);
  transition: background-color 0.15s ease;
}

[aria-checked="true"].ui-switch {
  background-color: var(--ui-ink);
}

.ui-switch-thumb {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background-color: #ffffff;
  transition: transform 0.15s ease, background-color 0.15s ease;
}

[aria-checked="true"] .ui-switch-thumb {
  background-color: var(--ui-on-ink);
}

.ui-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex-shrink: 0;
}

.ui-section-head {
  font-size: 11.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ui-muted);
}

.ui-section-meta {
  font-size: 11px;
  color: var(--ui-muted);
}

.ui-metric {
  font-variant-numeric: tabular-nums;
}

.ui-round-action {
  width: 28px;
  height: 28px;
}

@media (hover: none), (pointer: coarse) {
  .ui-round-action {
    width: 36px;
    height: 36px;
  }

  .ui-touch-target {
    position: relative;
  }

  .ui-touch-target::after {
    content: '';
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    min-width: 44px;
    min-height: 44px;
    width: 100%;
    height: 100%;
  }

  input.ui-input,
  textarea.ui-input,
  select.ui-input {
    font-size: 16px;
    min-height: 40px;
  }
}

[data-part="sidebar"] [aria-current="page"],
[data-part="sidebar"] [aria-current="true"] {
  background-color: var(--ui-surface);
  color: var(--ui-text);
  font-weight: 600;
}

.ui-divider-list > * + * {
  position: relative;
}

.ui-divider-list > * + *::before {
  content: "";
  position: absolute;
  top: 0;
  left: 12px;
  right: 12px;
  height: 1px;
  background-color: var(--ui-hairline);
  pointer-events: none;
}
`

export { uiStyleCss }
