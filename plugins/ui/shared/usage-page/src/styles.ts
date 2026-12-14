import { sandDarkPalette, sandLightPalette } from '@sand/ui'

function colors(palette: typeof sandDarkPalette | typeof sandLightPalette) {
  const roles = ['neutral', 'accent'] as const
  return roles.flatMap(role => Object.entries(palette[role]).map(([shade, value]) => '--usage-' + role + '-' + shade + ':' + value + ';')).join('')
}

export const styles = String.raw`
sand-usage-slot, sand-usage-slot [data-sand-theme] {display:contents}
sand-usage-slot [data-sand-theme] {font:inherit!important;color:inherit!important}
sand-usage-slot [data-sand-theme=dark],[data-usage-theme=dark] {${colors(sandDarkPalette)}}
sand-usage-slot [data-sand-theme=light],[data-usage-theme=light] {${colors(sandLightPalette)}}
@scope (sand-usage-slot, [data-usage-theme]) to (.sand-kit-host) {
 .contents{display:contents} .flex{display:flex} .grid{display:grid} .hidden{display:none} .inline-flex{display:inline-flex} .absolute{position:absolute}
 .fixed{position:fixed} .relative{position:relative} .z-50{z-index:50} .bottom-0{bottom:0px} .right-0{right:0px} .top-0{top:0px} .top-1\/2{top:50%}
 .flex-1{flex:1 1 0%} .flex-col{flex-direction:column} .flex-wrap{flex-wrap:wrap} .items-baseline{align-items:baseline} .items-center{align-items:center}
 .items-end{align-items:flex-end} .items-start{align-items:flex-start} .justify-between{justify-content:space-between} .shrink-0{flex-shrink:0}
 .grid-cols-1{grid-template-columns:repeat(1, minmax(0, 1fr))} .grid-cols-3{grid-template-columns:repeat(3, minmax(0, 1fr))} .cursor-default{cursor:default}
 .cursor-pointer{cursor:pointer} .overflow-auto{overflow:auto} .overflow-hidden{overflow:hidden} .overscroll-contain{overscroll-behavior:contain}
 .pointer-events-none{pointer-events:none} .gap-1{gap:0.25rem} .gap-1\.5{gap:0.375rem} .gap-10{gap:2.5rem} .gap-2{gap:0.5rem} .gap-3{gap:0.75rem}
 .gap-4{gap:1rem} .gap-5{gap:1.25rem} .gap-6{gap:1.5rem} .gap-px{gap:1px} .p-2{padding:0.5rem} .p-3{padding:0.75rem} .p-4{padding:1rem}
 .gap-x-2{column-gap:0.5rem} .gap-x-3{column-gap:0.75rem} .gap-x-4{column-gap:1rem} .gap-y-1{row-gap:0.25rem} .mx-auto{margin-inline:auto}
 .px-1{padding-inline:0.25rem} .px-2{padding-inline:0.5rem} .px-3{padding-inline:0.75rem} .px-4{padding-inline:1rem} .py-1\.5{padding-block:0.375rem}
 .py-2{padding-block:0.5rem} .py-3{padding-block:0.75rem} .mb-1{margin-bottom:0.25rem} .mb-2{margin-bottom:0.5rem} .ml-auto{margin-left:auto}
 .mt-1{margin-top:0.25rem} .mt-1\.5{margin-top:0.375rem} .mt-2{margin-top:0.5rem} .pb-12{padding-bottom:3rem} .pb-8{padding-bottom:2rem}
 .pl-10{padding-left:2.5rem} .pl-2{padding-left:0.5rem} .pl-4{padding-left:1rem} .pr-1{padding-right:0.25rem} .pr-3{padding-right:0.75rem}
 .pt-1{padding-top:0.25rem} .pt-2{padding-top:0.5rem} .pt-4{padding-top:1rem} .h-1{height:0.25rem} .h-2{height:0.5rem} .h-20{height:5rem}
 .h-3{height:0.75rem} .h-4{height:1rem} .h-48{height:12rem} .h-full{height:100%} .max-w-40{max-width:10rem} .max-w-48{max-width:12rem}
 .max-w-6xl{max-width:72rem} .min-h-0{min-height:0px} .min-w-0{min-width:0px} .min-w-40{min-width:10rem} .w-12{width:3rem} .w-16{width:4rem}
 .w-2{width:0.5rem} .w-20{width:5rem} .w-24{width:6rem} .w-3{width:0.75rem} .w-40{width:10rem} .w-full{width:100%} .font-medium{font-weight:500}
 .font-sans{font-family:ui-sans-serif, system-ui, sans-serif, Apple Color Emoji, Segoe UI Emoji} .font-semibold{font-weight:600} .text-left{text-align:left}
 .text-right{text-align:right} .truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .whitespace-nowrap{white-space:nowrap}
 .text-3xl{font-size:1.875rem;line-height:2.25rem} .text-sm{font-size:0.875rem;line-height:1.25rem} .text-xl{font-size:1.25rem;line-height:1.75rem}
 .text-xs{font-size:0.75rem;line-height:1rem} .border-t{border-width:0px;border-top-width:1px} .rounded-full{border-radius:9999px}
 .rounded-md{border-radius:0.375rem} .rounded-sm{border-radius:0.25rem} .rounded-t-sm{border-top-left-radius:0.25rem;border-top-right-radius:0.25rem}
 .shadow-xl{--usage-shadow:0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1);box-shadow:var(--usage-ring-shadow, 0 0 #0000), var(--usage-shadow, 0 0 #0000)}
 .bg-accent-500{background-color:var(--usage-accent-500)} .bg-neutral-100{background-color:var(--usage-neutral-100)}
 .bg-neutral-100\/50{background-color:color-mix(in srgb, var(--usage-neutral-100) 50%, transparent)}
 .bg-neutral-600{background-color:var(--usage-neutral-600)} .bg-neutral-700{background-color:var(--usage-neutral-700)}
 .bg-neutral-800{background-color:var(--usage-neutral-800)} .bg-neutral-900{background-color:var(--usage-neutral-900)}
 .bg-neutral-950{background-color:var(--usage-neutral-950)}
 .border-neutral-800\/60{border-color:color-mix(in srgb, var(--usage-neutral-800) 60%, transparent)}
 .text-neutral-100{color:var(--usage-neutral-100)} .text-neutral-200{color:var(--usage-neutral-200)}
 .text-neutral-400{color:var(--usage-neutral-400)} .text-neutral-500{color:var(--usage-neutral-500)}
 .text-neutral-600{color:var(--usage-neutral-600)} .opacity-45{opacity:0.45} .opacity-75{opacity:0.75}
 .transition-all{transition-property:all;transition-duration:150ms}
 .transition-colors{transition-property:color, background-color, border-color;transition-duration:150ms}
 .transition-opacity{transition-property:opacity;transition-duration:150ms}
 .-translate-x-1\/2{--usage-translate-x:-50%;translate:var(--usage-translate-x, 0) var(--usage-translate-y, 0)}
 .-translate-x-full{--usage-translate-x:-100%;translate:var(--usage-translate-x, 0) var(--usage-translate-y, 0)}
 .-translate-y-1\/2{--usage-translate-y:-50%;translate:var(--usage-translate-x, 0) var(--usage-translate-y, 0)}
 .translate-x-1{--usage-translate-x:0.25rem;translate:var(--usage-translate-x, 0) var(--usage-translate-y, 0)}
 .translate-y-1\/2{--usage-translate-y:50%;translate:var(--usage-translate-x, 0) var(--usage-translate-y, 0)}
 @media (hover:hover) {
 .hover\:bg-neutral-800:hover{background-color:var(--usage-neutral-800)}
 .hover\:bg-neutral-900\/70:hover{background-color:color-mix(in srgb, var(--usage-neutral-900) 70%, transparent)}
 .hover\:text-neutral-100:hover{color:var(--usage-neutral-100)}
 }
 @media (min-width:40rem) {
 .sm\:inline{display:inline} .sm\:block{display:block}
 .sm\:flex-row{flex-direction:row} .sm\:flex-wrap{flex-wrap:wrap} .sm\:items-center{align-items:center} .sm\:justify-between{justify-content:space-between}
 .sm\:justify-end{justify-content:flex-end} .sm\:shrink-0{flex-shrink:0} .sm\:gap-3{gap:0.75rem} .sm\:px-4{padding-inline:1rem}
 .sm\:px-6{padding-inline:1.5rem} .sm\:pb-12{padding-bottom:3rem} .sm\:pl-0{padding-left:0px} .sm\:pt-5{padding-top:1.25rem} .sm\:w-40{width:10rem}
 .sm\:w-48{width:12rem} .sm\:w-auto{width:auto} .sm\:text-right{text-align:right}
 }
 @media (min-width:48rem) {
 .md\:flex-row{flex-direction:row} .md\:items-start{align-items:flex-start} .md\:gap-4{gap:1rem} .md\:w-48{width:12rem}
 }
 @media (min-width:64rem) {
 .lg\:grid-cols-2{grid-template-columns:repeat(2, minmax(0, 1fr))}
 }
}
`
