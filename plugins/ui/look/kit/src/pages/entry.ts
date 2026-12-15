import { sig } from '@sand/reactive'
import { SandThemeProvider } from '@sand/ui'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { kit } from '../kit'

export function mount(host: HTMLElement, children: React.ReactNode) {
  const root = createRoot(host)
  const media = matchMedia('(prefers-color-scheme: light)')
  const paint = () => {
    const mode = media.matches ? 'light' : 'dark'
    document.documentElement.dataset.sandTheme = mode
    root.render(React.createElement(SandThemeProvider, { mode, children }))
  }
  paint()
  media.addEventListener('change', paint)
  return () => {
    media.removeEventListener('change', paint)
    root.unmount()
  }
}

Object.assign(window, { sandKit: { kit, React, sig, mount } })
