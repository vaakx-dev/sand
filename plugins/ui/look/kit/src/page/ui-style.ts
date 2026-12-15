const uiStyleCss = `[data-sand-theme] {
  --ui-canvas: var(--sand-color-neutral-900);
  --ui-surface: var(--sand-color-neutral-950);
  --ui-raised: var(--sand-color-neutral-800);
  --ui-raised-hover: color-mix(in srgb, var(--ui-raised), var(--ui-text) 6%);
  --ui-raised-focus: color-mix(in srgb, var(--ui-raised), var(--ui-text) 10%);
  --ui-text: var(--sand-color-neutral-100);
  --ui-ink: var(--ui-text);
  --ui-muted: var(--sand-color-neutral-400);
  --ui-on-ink: var(--sand-color-accent-950);
  --ui-border: color-mix(in srgb, var(--ui-surface), var(--ui-text) 10%);
  --ui-hairline: color-mix(in srgb, var(--ui-surface), var(--ui-text) 8%);
  --ui-indicator: color-mix(in srgb, var(--ui-ink) 55%, transparent);
  --ui-switch-off: color-mix(in srgb, var(--ui-raised), var(--ui-text) 24%);
}

[data-sand-theme="dark"] {
  --ui-page: var(--sand-color-accent-950);
  --ui-selected: color-mix(in srgb, var(--ui-raised), var(--ui-text) 16%);
}

[data-sand-theme="light"] {
  --ui-page: #eeeeee;
  --ui-selected: var(--ui-surface);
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
    min-height: 36px;
    height: 36px;
  }
}

.ui-floating {
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.45);
}

.ui-row {
  border-radius: 6px;
}

@media (hover: hover) {
  .ui-row {
    transition: background-color 150ms cubic-bezier(0.22, 1, 0.36, 1), color 150ms cubic-bezier(0.22, 1, 0.36, 1);
  }
}

.ui-control {
  border-radius: 6px;
  line-height: 1;
  transition: background-color 150ms cubic-bezier(0.22, 1, 0.36, 1), color 150ms cubic-bezier(0.22, 1, 0.36, 1), border-color 150ms cubic-bezier(0.22, 1, 0.36, 1);
}

.ui-pill {
  border-radius: 4px;
  line-height: 1;
  transition: background-color 150ms cubic-bezier(0.22, 1, 0.36, 1), color 150ms cubic-bezier(0.22, 1, 0.36, 1), border-color 150ms cubic-bezier(0.22, 1, 0.36, 1);
}

.ui-input {
  border-radius: 6px;
  background-color: var(--ui-raised);
  border: 1px solid var(--ui-hairline);
  transition: background-color 150ms cubic-bezier(0.22, 1, 0.36, 1), border-color 150ms cubic-bezier(0.22, 1, 0.36, 1);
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
  background-color: var(--ui-page);
  border-color: var(--ui-hairline);
}

label.ui-input:hover,
.ui-input[data-search="true"]:hover,
[data-search="true"] .ui-input:hover {
  background-color: var(--ui-surface);
  border-color: var(--ui-border);
}

label.ui-input:focus-within,
.ui-input[data-search="true"]:focus,
.ui-input[data-search="true"]:focus-within {
  background-color: var(--ui-surface);
  border-color: var(--ui-indicator);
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
  padding: 2px;
  background-color: var(--ui-switch-off);
  border: 1px solid var(--ui-hairline);
  transition: background-color 150ms cubic-bezier(0.22, 1, 0.36, 1), border-color 150ms cubic-bezier(0.22, 1, 0.36, 1);
}

[aria-checked="true"].ui-switch {
  background-color: var(--ui-ink);
  border-color: transparent;
}

.ui-switch-thumb {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background-color: #ffffff;
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.25);
  transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1), background-color 150ms cubic-bezier(0.22, 1, 0.36, 1);
}

[aria-checked="true"] .ui-switch-thumb {
  background-color: var(--ui-on-ink);
  box-shadow: none;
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

.ui-page-h1 {
  font-size: 21px;
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.25;
  color: var(--ui-text);
}

.ui-page-column {
  max-width: 740px;
}

.ui-settings-row {
  min-height: 44px;
  padding: 8px 14px;
  gap: 6px 12px;
}

.ui-toggle-row:has(button[role=switch]) {
  flex-wrap: nowrap;
  cursor: pointer;
}

.ui-toggle-row:has(button[role=switch]):hover {
  background: color-mix(in srgb, var(--ui-raised) 60%, transparent);
}

.ui-settings-label {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
}

@media (min-width: 640px) {
  .ui-settings-row {
    gap: 8px 20px;
  }

  .ui-settings-label {
    flex-basis: 240px;
  }
}

.ui-settings-title {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--ui-text);
}

.ui-settings-desc {
  font-size: 12.5px;
  line-height: 1.4;
  margin-top: 2px;
  color: var(--ui-muted);
}

.ui-settings-desc:empty {
  display: none;
}

[data-part="settings"] .ui-control,
[data-part="settings"] input.ui-input,
[data-part="settings"] select.ui-input {
  min-height: 30px;
  font-size: 13.5px;
}

.ui-rail {
  border-right: 1px solid var(--ui-hairline);
}

.ui-rail-divider {
  height: 1px;
  background-color: var(--ui-hairline);
  margin: 8px 10px;
}

.ui-rail-group + .ui-rail-group {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--ui-hairline);
}

.ui-rail-list {
  gap: 2px;
}

.ui-rail-row {
  padding: 4px 8px;
}

.ui-rail-foot {
  border-top: 1px solid var(--ui-hairline);
  padding-top: 6px;
}

.ui-rail-search {
  height: 32px;
  min-height: 32px;
  padding: 0 10px;
}

@media (hover: none), (pointer: coarse) {
  .ui-rail-search {
    height: 36px;
    min-height: 36px;
  }
}

.ui-confirm-card {
  padding: 16px;
  width: 320px;
  max-width: 380px;
}

.ui-confirm-title {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ui-text);
}

.ui-confirm-body {
  font-size: 12.5px;
  line-height: 1.45;
  margin-top: 6px;
  color: var(--ui-muted);
}

.ui-confirm-actions {
  margin-top: 16px;
}

.ui-palette-head {
  border-bottom: 1px solid var(--ui-hairline);
}

.ui-keycap {
  height: 22px;
  min-width: 22px;
  background-color: var(--ui-raised);
  border-radius: 4px;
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
    width: 34px;
    height: 34px;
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
    min-height: 36px;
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
  left: 14px;
  right: 14px;
  height: 1px;
  background-color: var(--ui-hairline);
  pointer-events: none;
}
`

export { uiStyleCss }
