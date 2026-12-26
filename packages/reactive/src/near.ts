import { intersectionObserver } from './browser'

const NEAR_MARGIN = '800px'
const FAR_MARGIN = '2400px'

export const onceNearView = (element: Element, enter: () => void, leave?: () => void) => {
  let active = false
  const near = intersectionObserver(
    element,
    entries => {
      if (active || !entries.at(-1)?.isIntersecting) return
      active = true
      if (!leave) near.disconnect()
      enter()
    },
    { rootMargin: NEAR_MARGIN, scrollMargin: NEAR_MARGIN },
  )
  if (!leave) return
  intersectionObserver(
    element,
    entries => {
      if (!active || entries.at(-1)?.isIntersecting) return
      active = false
      leave()
    },
    { rootMargin: FAR_MARGIN, scrollMargin: FAR_MARGIN },
  )
}
