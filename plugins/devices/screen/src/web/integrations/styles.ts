import { sandDarkPalette, sandLightPalette } from '@sand/ui'

function colors(palette: typeof sandDarkPalette | typeof sandLightPalette) {
  const roles = ['neutral', 'accent', 'success', 'danger', 'warning'] as const
  return roles.flatMap(role => Object.entries(palette[role]).map(([shade, value]) => `--device-${role}-${shade}:${value};`)).join('')
}

export const deviceStyles = String.raw`
sand-device-view, sand-device-view [data-sand-theme] {display:contents}
sand-device-view [data-sand-theme=light] {${colors(sandLightPalette)}}
sand-device-view [data-sand-theme=dark] {${colors(sandDarkPalette)}}
@scope (sand-device-view) {
  .flex{display:flex} .inline-flex{display:inline-flex} .flex-col{flex-direction:column} .flex-wrap{flex-wrap:wrap} .flex-nowrap{flex-wrap:nowrap}
  .flex-1{flex:1 1 0%} .shrink-0{flex-shrink:0} .contents{display:contents} .block{display:block} .hidden{display:none}
  .grid{display:grid} .grid-cols-4{grid-template-columns:repeat(4,minmax(0,1fr))}
  .items-start{align-items:flex-start} .items-center{align-items:center} .items-baseline{align-items:baseline}
  .justify-between{justify-content:space-between} .justify-center{justify-content:center} .justify-end{justify-content:flex-end}
  .relative{position:relative} .absolute{position:absolute} .fixed{position:fixed} .inset-0{inset:0} .top-0{top:0} .left-0{left:0}
  .left-2{left:8px} .top-2{top:8px} .right-2{right:8px} .right-4{right:16px} .bottom-2{bottom:8px} .bottom-20{bottom:80px} .z-30{z-index:30} .z-40{z-index:40}
  .gap-px{gap:1px} .gap-1{gap:4px} .gap-1\.5{gap:6px} .gap-2{gap:8px} .gap-3{gap:12px} .gap-4{gap:16px} .gap-6{gap:24px}
  .p-1{padding:4px} .p-1\.5{padding:6px} .p-2{padding:8px} .p-3{padding:12px} .p-4{padding:16px}
  .px-1{padding-inline:4px} .px-1\.5{padding-inline:6px} .px-2{padding-inline:8px} .px-3{padding-inline:12px} .px-4{padding-inline:16px}
  .py-1{padding-block:4px} .py-1\.5{padding-block:6px} .py-2{padding-block:8px} .py-3{padding-block:12px} .py-4{padding-block:16px} .py-10{padding-block:40px}
  .pt-1{padding-top:4px} .pt-2{padding-top:8px} .pb-1{padding-bottom:4px} .pb-2{padding-bottom:8px} .pb-3{padding-bottom:12px} .pb-4{padding-bottom:16px}
  .pl-6{padding-left:24px} .pl-12{padding-left:48px} .mb-1\.5{margin-bottom:6px} .mb-3{margin-bottom:12px} .ml-auto{margin-left:auto} .mx-auto{margin-inline:auto}
  .-ml-2{margin-left:-8px} .-mx-2{margin-inline:-8px} .-my-1\.5{margin-block:-6px}
  .min-h-0{min-height:0} .min-w-0{min-width:0} .min-w-48{min-width:192px} .max-w-full{max-width:100%} .max-w-80{max-width:320px} .max-w-md{max-width:448px} .max-w-xl{max-width:576px} .max-h-80{max-height:320px}
  .h-1{height:4px} .h-1\.5{height:6px} .h-2{height:8px} .h-6{height:24px} .h-8{height:32px} .h-10{height:40px} .h-64{height:256px} .h-fit{height:fit-content} .h-full{height:100%}
  .w-1\.5{width:6px} .w-2{width:8px} .w-3{width:12px} .w-6{width:24px} .w-10{width:40px} .w-20{width:80px} .w-24{width:96px} .w-48{width:192px} .w-64{width:256px} .w-full,[data-device-picker]>span{width:100%}
  .overflow-auto{overflow:auto} .overflow-y-auto{overflow-y:auto} .overflow-hidden{overflow:hidden} .overscroll-contain{overscroll-behavior:contain} .object-contain{object-fit:contain}
  .pointer-events-none{pointer-events:none} .pointer-events-auto{pointer-events:auto} .touch-none{touch-action:none} .select-none{user-select:none}
  .cursor-move{cursor:move} .cursor-pointer{cursor:pointer} .cursor-grab{cursor:grab}
  .truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .wrap-anywhere,.break-words{overflow-wrap:anywhere} .whitespace-pre-line{white-space:pre-line} .whitespace-pre-wrap{white-space:pre-wrap}
  .line-clamp-2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .text-xs{font-size:12px;line-height:16px} .text-xl{font-size:20px;line-height:28px} .font-medium{font-weight:500} .font-semibold{font-weight:600} .font-mono{font-family:monospace}
  .leading-none{line-height:1} .leading-snug{line-height:1.375} .tabular-nums{font-variant-numeric:tabular-nums} .text-left{text-align:left} .text-center{text-align:center}
  .rounded{border-radius:4px} .rounded-md{border-radius:6px} .rounded-lg{border-radius:8px} .rounded-full{border-radius:999px}
  .border{border-width:1px} .border-t{border-top-width:1px} .border-b{border-bottom-width:1px} .shadow-lg{box-shadow:0 8px 24px #0003}
  .border-neutral-700{border-color:var(--device-neutral-700)} .border-neutral-800{border-color:var(--device-neutral-800)}
  .bg-success-400{background:var(--device-success-400)} .bg-warning-400{background:var(--device-warning-400)} .bg-danger-400{background:var(--device-danger-400)} .bg-accent-500{background:var(--device-accent-500)}
  .bg-neutral-100{background:var(--device-neutral-100)} .bg-neutral-600{background:var(--device-neutral-600)} .bg-neutral-800,.hover\:bg-neutral-800:hover{background:var(--device-neutral-800)}
  .bg-neutral-900{background:var(--device-neutral-900)} .bg-neutral-950{background:var(--device-neutral-950)}
  .text-neutral-100,.hover\:text-neutral-100:hover{color:var(--device-neutral-100)} .text-neutral-200,.hover\:text-neutral-200:hover{color:var(--device-neutral-200)}
  .text-neutral-400{color:var(--device-neutral-400)} .text-neutral-500{color:var(--device-neutral-500)} .text-neutral-900{color:var(--device-neutral-900)}
  .text-danger-400{color:var(--device-danger-400)} .text-warning-400{color:var(--device-warning-400)} .text-warning-300{color:var(--device-warning-300)}
  .disabled\:opacity-40:disabled{opacity:.4} .opacity-50{opacity:.5} .ring-1{box-shadow:inset 0 0 0 1px currentColor}
  .bg-neutral-900\/85{background:color-mix(in srgb,var(--device-neutral-900) 85%,transparent)}
  .bg-neutral-900\/95{background:color-mix(in srgb,var(--device-neutral-900) 95%,transparent)}
  .bg-neutral-950\/70{background:color-mix(in srgb,var(--device-neutral-950) 70%,transparent)}
  .bg-neutral-950\/85{background:color-mix(in srgb,var(--device-neutral-950) 85%,transparent)}
  .bg-warning-400\/10{background:color-mix(in srgb,var(--device-warning-400) 10%,transparent)}
  .hover\:bg-warning-400\/25:hover{background:color-mix(in srgb,var(--device-warning-400) 25%,transparent)}
  .bg-danger-950\/30{background:color-mix(in srgb,var(--device-danger-950) 30%,transparent)}
  .bg-danger-500\/20{background:color-mix(in srgb,var(--device-danger-500) 20%,transparent)}
  .aria-pressed\:bg-accent-500\/15[aria-pressed=true]{background:color-mix(in srgb,var(--device-accent-500) 15%,transparent)}
  .border-danger-500\/40{border-color:color-mix(in srgb,var(--device-danger-500) 40%,transparent)}
  .border-warning-500\/40{border-color:color-mix(in srgb,var(--device-warning-500) 40%,transparent)}
  .border-warning-400\/80{border-color:color-mix(in srgb,var(--device-warning-400) 80%,transparent)}
  .focus-visible\:ring-2:focus-visible{outline:2px solid var(--device-neutral-600)}
  .transition-colors{transition:color 150ms ease-out,background-color 150ms ease-out}
  @media(max-width:639px){.ui-settings-row:has(> [data-device-actions]){column-gap:8px}.ui-settings-row>[data-device-actions]{gap:4px}}
  @media(min-width:768px){.md\:py-16{padding-block:64px}}
}
`
