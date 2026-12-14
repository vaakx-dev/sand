import { sandDarkPalette, sandLightPalette } from '@sand/ui'

function colors(palette: typeof sandDarkPalette | typeof sandLightPalette) {
  const roles = ['neutral', 'accent'] as const
  return roles.flatMap(role => Object.entries(palette[role]).map(([shade, value]) => '--calendar-' + role + '-' + shade + ':' + value + ';')).join('')
}

export const styles = String.raw`
sand-calendar-slot, sand-calendar-slot [data-sand-theme] {display:contents}
sand-calendar-slot [data-sand-theme] {font:inherit!important;color:inherit!important}
sand-calendar-slot [data-sand-theme=dark] {${colors(sandDarkPalette)}}
sand-calendar-slot [data-sand-theme=light] {${colors(sandLightPalette)}}
@scope (sand-calendar-slot) to (.sand-kit-host) {
 .block{display:block} .contents{display:contents} .flex{display:flex} .hidden{display:none} .absolute{position:absolute} .relative{position:relative}
 .inset-0{inset:0px} .inset-x-0{left:0px;right:0px} .right-2{right:0.5rem} .flex-1{flex:1 1 0%} .flex-col{flex-direction:column}
 .items-center{align-items:center} .items-start{align-items:flex-start} .justify-center{justify-content:center} .shrink-0{flex-shrink:0}
 .cursor-pointer{cursor:pointer} .overflow-auto{overflow:auto} .overflow-hidden{overflow:hidden} .overscroll-contain{overscroll-behavior:contain}
 .pointer-events-none{pointer-events:none} .resize-none{resize:none} .gap-1{gap:0.25rem} .gap-2{gap:0.5rem} .gap-3{gap:0.75rem} .gap-4{gap:1rem}
 .gap-px{gap:1px} .mx-auto{margin-inline:auto} .px-1\.5{padding-inline:0.375rem} .px-2{padding-inline:0.5rem} .px-3{padding-inline:0.75rem}
 .px-4{padding-inline:1rem} .px-px{padding-inline:1px} .py-1{padding-block:0.25rem} .py-2{padding-block:0.5rem} .py-4{padding-block:1rem}
 .py-px{padding-block:1px} .-ml-1{margin-left:-0.25rem} .pb-1{padding-bottom:0.25rem} .pb-2{padding-bottom:0.5rem} .pb-8{padding-bottom:2rem}
 .pl-24{padding-left:6rem} .pr-2{padding-right:0.5rem} .pt-1{padding-top:0.25rem} .pt-2{padding-top:0.5rem} .pt-4{padding-top:1rem} .h-10{height:2.5rem}
 .h-2{height:0.5rem} .h-5{height:1.25rem} .h-6{height:1.5rem} .h-8{height:2rem} .h-full{height:100%} .h-px{height:1px} .min-h-0{min-height:0px}
 .min-h-8{min-height:2rem} .min-w-0{min-width:0px} .w-12{width:3rem} .w-2{width:0.5rem} .w-20{width:5rem} .w-32{width:8rem} .w-40{width:10rem}
 .w-6{width:1.5rem} .w-full{width:100%} .break-words{overflow-wrap:break-word} .font-medium{font-weight:500}
 .tabular-nums{font-variant-numeric:tabular-nums} .text-left{text-align:left} .truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .whitespace-pre-wrap{white-space:pre-wrap} .line-clamp-1{overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1}
 .line-clamp-2{overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
 .line-clamp-3{overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3}
 .line-clamp-4{overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4}
 .line-clamp-5{overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:5}
 .line-clamp-6{overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:6} .text-base{font-size:1rem;line-height:1.5rem}
 .text-sm{font-size:0.875rem;line-height:1.25rem} .text-xs{font-size:0.75rem;line-height:1rem} .leading-relaxed{line-height:1.625}
 .border-t{border-width:0px;border-top-width:1px} .outline-none{outline:2px solid transparent;outline-offset:2px} .ring-inset{--calendar-ring-inset:inset}
 .rounded-full{border-radius:9999px} .rounded-md{border-radius:0.375rem} .bg-accent-500{background-color:var(--calendar-accent-500)}
 .bg-neutral-800{background-color:var(--calendar-neutral-800)} .border-neutral-800{border-color:var(--calendar-neutral-800)}
 .placeholder\:text-neutral-500::placeholder{color:var(--calendar-neutral-500)} .text-accent-950{color:var(--calendar-accent-950)}
 .text-neutral-100{color:var(--calendar-neutral-100)} .text-neutral-200{color:var(--calendar-neutral-200)}
 .text-neutral-400{color:var(--calendar-neutral-400)} .text-neutral-500{color:var(--calendar-neutral-500)}
 .transition-colors{transition-property:color, background-color, border-color;transition-duration:150ms}
 .-translate-y-1\/2{--calendar-translate-y:-50%;translate:var(--calendar-translate-x, 0) var(--calendar-translate-y, 0)}
 @media (hover:hover) {
 .group:hover .group-hover\:bg-neutral-700\/40{background-color:color-mix(in srgb, var(--calendar-neutral-700) 40%, transparent)}
 .hover\:bg-neutral-800\/60:hover{background-color:color-mix(in srgb, var(--calendar-neutral-800) 60%, transparent)}
 }
 @media (hover:none) {
 .touch\:min-h-12{min-height:3rem} .touch\:min-h-8{min-height:2rem} .touch\:text-base{font-size:1rem;line-height:1.5rem}
 }
 @media (min-width:40rem) {
 .sm\:px-6{padding-inline:1.5rem} .sm\:pb-12{padding-bottom:3rem} .sm\:pt-5{padding-top:1.25rem}
 }
 @media (min-width:48rem) {
 .md\:text-sm{font-size:0.875rem;line-height:1.25rem}
 }
}
`
