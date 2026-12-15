import { listen } from '@sand/reactive'

const register = () =>
  navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(error => console.error('service worker', error))

export const registerWorker = () => {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return
  listen(window, 'load', register, { once: true })
}
