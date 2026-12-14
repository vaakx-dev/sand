import { type ReactNode, useEffect, useRef, useState } from 'react'

const MARGIN = '1200px 0px'
const scrolls = (element: Element) => /auto|scroll/.test(getComputedStyle(element).overflowY)

const scrollRoot = (element: Element): Element | null => {
  const parent = element.parentElement
  if (!parent) return null
  return scrolls(parent) ? parent : scrollRoot(parent)
}

export function NearView({ estimatePx, render }: { estimatePx: number; render: () => ReactNode }) {
  const [near, setNear] = useState(false)
  const [heightPx, setHeightPx] = useState(estimatePx)
  const ref = useRef<HTMLDivElement | null>(null)
  const nearRef = useRef(false)

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const observer = new IntersectionObserver(
      entries => {
        const entry = entries.at(-1)
        if (!entry) return
        if (nearRef.current && !entry.isIntersecting) setHeightPx(entry.boundingClientRect.height)
        nearRef.current = entry.isIntersecting
        setNear(entry.isIntersecting)
      },
      { root: scrollRoot(element), rootMargin: MARGIN },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={ref} style={{ minWidth: 0, minHeight: near ? undefined : `${heightPx}px` }}>
      {near ? render() : null}
    </div>
  )
}
