import { sig, useSignal } from '@sand/reactive'
import { DomBridge, mountReact, SandThemeProvider, sandDarkPalette, sandLightPalette, useSandTheme } from '@sand/ui'
import { useSyncExternalStore, type Context, type ReactElement } from 'react'
import { createPortal, flushSync } from 'react-dom'

const theme = () => (document.documentElement.style.colorScheme === 'light' ? 'light' : 'dark')
const watchTheme = (refresh: () => void) => {
  const observer = new MutationObserver(refresh)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  return () => observer.disconnect()
}

function colors(palette: typeof sandDarkPalette | typeof sandLightPalette) {
  return (['neutral', 'accent', 'danger', 'success', 'warning'] as const)
    .flatMap(role => Object.entries(palette[role]).map(([shade, color]) => `--plugin-${role}-${shade}:${color};`))
    .join('')
}

const styles = String.raw`
sand-plugin-view [data-sand-theme]{display:contents}
sand-plugin-view [data-sand-theme=dark]{${colors(sandDarkPalette)}}
sand-plugin-view [data-sand-theme=light]{${colors(sandLightPalette)}}
@scope (sand-plugin-view) to (.sand-dom-slot) {
  .block{display:block}.inline-flex{display:inline-flex}.flex{display:flex}.contents{display:contents}.hidden{display:none}
  .flex-col{flex-direction:column}.flex-wrap{flex-wrap:wrap}.flex-1{flex:1 1 0%}.shrink-0{flex-shrink:0}
  .items-baseline{align-items:baseline}.items-center{align-items:center}.justify-center{justify-content:center}.justify-between{justify-content:space-between}.justify-end{justify-content:flex-end}
  .grid{display:grid}.grid-cols-1{grid-template-columns:minmax(0,1fr)}.grid-cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}
  .gap-1{gap:.25rem}.gap-2{gap:.5rem}.gap-3{gap:.75rem}.gap-4{gap:1rem}.gap-5{gap:1.25rem}.gap-6{gap:1.5rem}.gap-8{gap:2rem}
  .gap-x-2{column-gap:.5rem}.gap-x-6{column-gap:1.5rem}.gap-y-3{row-gap:.75rem}
  .fixed{position:fixed}.relative{position:relative}.absolute{position:absolute}.inset-0{inset:0}.inset-x-0{inset-inline:0}.bottom-0{bottom:0}.right-1{right:.25rem}.bottom-1{bottom:.25rem}.z-30{z-index:30}
  .p-2{padding:.5rem}.p-3{padding:.75rem}.p-4{padding:1rem}.px-1{padding-inline:.25rem}.px-2{padding-inline:.5rem}.px-3{padding-inline:.75rem}.py-2{padding-block:.5rem}.py-px{padding-block:1px}
  .pl-px{padding-left:1px}.pl-3{padding-left:.75rem}.pr-2{padding-right:.5rem}.pr-3{padding-right:.75rem}.pt-3{padding-top:.75rem}.pb-1{padding-bottom:.25rem}.pb-3{padding-bottom:.75rem}
  .-mx-4{margin-inline:-1rem}.my-2{margin-block:.5rem}.mb-1{margin-bottom:.25rem}.mb-2{margin-bottom:.5rem}
  .min-w-0{min-width:0}.min-w-48{min-width:12rem}.min-h-0{min-height:0}.min-h-6{min-height:1.5rem}.min-h-8{min-height:2rem}
  .max-h-32{max-height:8rem}.max-h-80{max-height:20rem}.max-h-96{max-height:24rem}.max-h-full{max-height:100%}.max-w-48{max-width:12rem}.max-w-full{max-width:100%}.max-w-1\/2{max-width:50%}
  .w-0{width:0}.w-6{width:1.5rem}.w-12{width:3rem}.w-16{width:4rem}.w-64{width:16rem}.w-full{width:100%}.w-auto{width:auto}
  .h-1{height:.25rem}.h-6{height:1.5rem}.h-16{height:4rem}.h-40{height:10rem}.h-full{height:100%}.h-auto{height:auto}
  .overflow-hidden{overflow:hidden}.overflow-auto{overflow:auto}.object-contain{object-fit:contain}.object-cover{object-fit:cover}.aspect-video{aspect-ratio:16/9}
  .rounded,.rounded-sm{border-radius:.25rem}.rounded-md{border-radius:.375rem}.rounded-lg{border-radius:.5rem}.rounded-xl{border-radius:.75rem}.rounded-full{border-radius:9999px}.rounded-t-md{border-radius:.375rem .375rem 0 0}
  .border-l{border-left:1px solid}.border-neutral-700{border-color:var(--plugin-neutral-700)}.ring-1{box-shadow:0 0 0 1px var(--plugin-ring,currentColor)}.ring-neutral-700{--plugin-ring:var(--plugin-neutral-700)}.ring-neutral-800{--plugin-ring:var(--plugin-neutral-800)}
  .bg-neutral-600{background-color:var(--plugin-neutral-600)}.bg-neutral-800{background-color:var(--plugin-neutral-800)}.bg-neutral-900{background-color:var(--plugin-neutral-900)}.bg-neutral-950{background-color:var(--plugin-neutral-950)}
  .bg-neutral-900\/90{background-color:color-mix(in srgb,var(--plugin-neutral-900) 90%,transparent)}.bg-neutral-900\/60{background-color:color-mix(in srgb,var(--plugin-neutral-900) 60%,transparent)}
  .bg-neutral-950\/75{background-color:color-mix(in srgb,var(--plugin-neutral-950) 75%,transparent)}.bg-neutral-950\/80{background-color:color-mix(in srgb,var(--plugin-neutral-950) 80%,transparent)}
  .bg-success-500\/10{background-color:color-mix(in srgb,var(--plugin-success-500) 10%,transparent)}.bg-danger-500\/10{background-color:color-mix(in srgb,var(--plugin-danger-500) 10%,transparent)}
  .text-neutral-100,.hover\:text-neutral-100:hover{color:var(--plugin-neutral-100)}.text-neutral-200{color:var(--plugin-neutral-200)}.text-neutral-400{color:var(--plugin-neutral-400)}.text-neutral-500{color:var(--plugin-neutral-500)}
  .text-success-200{color:var(--plugin-success-200)}.text-success-400{color:var(--plugin-success-400)}.text-danger-200{color:var(--plugin-danger-200)}.text-danger-400{color:var(--plugin-danger-400)}.text-warning-400{color:var(--plugin-warning-400)}.text-accent-400{color:var(--plugin-accent-400)}.text-violet-400{color:#a78bfa}
  .text-xs{font-size:.75rem;line-height:1rem}.text-sm{font-size:.875rem;line-height:1.25rem}.leading-none{line-height:1}.font-medium{font-weight:500}.font-semibold{font-weight:600}
  .font-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace}.tabular-nums{font-variant-numeric:tabular-nums}.text-right{text-align:right}
  .truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.whitespace-pre-line{white-space:pre-line}.whitespace-pre-wrap{white-space:pre-wrap}.wrap-anywhere{overflow-wrap:anywhere}
  .no-underline{text-decoration:none}.underline,.hover\:underline:hover{text-decoration:underline}.transition-all{transition:all 150ms ease-out}
  .cursor-pointer{cursor:pointer}.cursor-grab{cursor:grab}.cursor-zoom-in{cursor:zoom-in}.pointer-events-none{pointer-events:none}.touch-none{touch-action:none}.select-none{user-select:none}
}`

const portals = sig<ReactElement[]>([])
let nextId = 0
let leases = 0
let unmount: (() => void) | undefined

function Views() {
  return useSignal(portals)
}

function PluginRoot() {
  const mode = useSyncExternalStore(watchTheme, theme, theme)
  return (
    <SandThemeProvider mode={mode}>
      <style href="sand-plugin-view" precedence="plugin-view">{styles}</style>
      <Views />
    </SandThemeProvider>
  )
}

function View({ host, tree }: { host: HTMLElement; tree: ReactElement }) {
  const { mode } = useSandTheme()
  return createPortal(<div data-sand-theme={mode}>{tree}</div>, host)
}

export function retainViews() {
  unmount ??= flushSync(() => mountReact(<PluginRoot />, document.createElement('div'), { withProvider: false }))
  leases++
  return () => {
    if (--leases) return
    unmount?.()
    unmount = undefined
  }
}

export function mountView(root: HTMLElement, tree: ReactElement, bridge: Context<typeof DomBridge | null>) {
  const release = retainViews()
  const view = <View key={++nextId} host={root} tree={<bridge.Provider value={DomBridge}>{tree}</bridge.Provider>} />
  flushSync(() => portals.update(current => [...current, view]))
  return () => {
    flushSync(() => portals.update(current => current.filter(item => item !== view)))
    release()
  }
}
