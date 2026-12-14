import { useComputed, useSignal, type Derive } from '@sand/reactive'
import { DomBridge, DomNode, HybridNode, hasOpenLayer, useSandTheme } from '@sand/ui'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bar } from './bar'
import type { AnyAside, SubjectProjects } from './contract'
import { Z_STICKY } from './drawer'
import { PANEL_WIDTH } from './layout'
import type { AsideToggle, Model } from './model'

type Surface = 'card' | 'panel'

function KitIcon({ model, name, size }: { model: Model; name: string; size?: number | 'sm' }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const el = model.kit.icon(name, size)
      container.appendChild(el)
      return () => el.remove()
    },
    [model.kit, name, size],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function CloseBtn({ model, title, onClick }: { model: Model; title: string; onClick: () => void }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const btn = model.kit.closeButton({ title, onClick })
      container.appendChild(btn)
      return () => btn.remove()
    },
    [model.kit, title, onClick],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

function AsideToggleButton({ model, spec }: { model: Model; spec: AsideToggle }) {
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const { tokens } = useSandTheme()
  const shown = useComputed(() => model.asideShown(spec))

  const button = (
    <button
      type="button"
      title={spec.label}
      aria-label={spec.label}
      aria-expanded={shown}
      className="ui-icon-btn"
      style={{
        display: 'inline-flex',
        height: 32,
        width: 32,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        border: 'none',
        cursor: 'pointer',
        backgroundColor: shown ? tokens.backgroundHover : 'transparent',
        color: shown ? tokens.color : tokens.colorMuted,
      }}
      onClick={() => model.showAside(spec.id, !shown)}
    >
      <KitIcon model={model} name={spec.icon} />
    </button>
  )

  if (spec.kind !== 'card') return button

  return (
    <div ref={anchorRef} style={{ position: 'relative', display: 'flex' }}>
      {button}
      <AsidePopover model={model} anchorRef={anchorRef} />
    </div>
  )
}

export function AsideToggles({ model, asides }: { model: Model; asides: Derive<AsideToggle[]> }) {
  const list = useSignal(asides)

  return (
    <div style={{ display: 'flex', flexShrink: 0, alignItems: 'center', gap: 4 }}>
      {list.map(spec => (
        <AsideToggleButton key={spec.id} model={model} spec={spec} />
      ))}
    </div>
  )
}

function ProjectPickerBridge({ model, projects, surface }: { model: Model; projects: SubjectProjects; surface: Surface }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const { cardItem, choiceItem, dropdown, projectIcon, cardRule } = model.kit
      const position = projects.list.findIndex(project => project.id === projects.picked.id) + 1
      const picker = dropdown({
        width: '100%',
        trigger: press =>
          cardItem(
            {
              ...press,
              'aria-label': 'Project',
              lead: projectIcon(projects.picked.name, projects.picked.icon),
              end: `${position} of ${projects.list.length}`,
              menu: true,
            },
            projects.picked.name,
          ),
        items: close =>
          projects.list.map(project => {
            const spanEl = document.createElement('span')
            spanEl.style.flex = '1'
            spanEl.style.overflow = 'hidden'
            spanEl.style.textOverflow = 'ellipsis'
            spanEl.style.whiteSpace = 'nowrap'
            spanEl.textContent = project.name
            return choiceItem(
              {
                selected: project.id === projects.picked.id,
                onClick: () => {
                  close()
                  projects.pick(project.id)
                },
              },
              projectIcon(project.name, project.icon),
              spanEl,
            )
          }),
      })
      container.appendChild(picker)
      let rule: HTMLElement | undefined
      if (surface === 'card') {
        rule = cardRule()
        container.appendChild(rule)
      }
      return () => {
        picker.remove()
        rule?.remove()
      }
    },
    [model.kit, projects, surface],
  )

  return (
    <DomBridge
      mount={mount}
      style={{
        display: 'flex',
        flexShrink: 0,
        flexDirection: 'column',
        ...(surface === 'panel' ? { paddingLeft: 6, paddingRight: 6, paddingBottom: 4 } : {}),
      }}
    />
  )
}

function ProjectRow({ model, surface }: { model: Model; surface: Surface }) {
  const key = useComputed(() => {
    const projects = model.subjectOf(model.current.get())?.projects
    return projects ? JSON.stringify([projects.list, projects.picked]) : ''
  })
  const projects = key ? model.subjectOf(model.current.get())?.projects : undefined
  if (!projects) return null
  return <ProjectPickerBridge key={key} model={model} projects={projects} surface={surface} />
}

function AsideContent({ model, spec }: { model: Model; spec: AnyAside }) {
  const content = useMemo(() => spec.render(() => model.current.get()), [model, spec])
  return <HybridNode value={content} />
}

function AsideHead({ model, spec, surface }: { model: Model; spec: AnyAside; surface: Surface }) {
  const { tokens } = useSandTheme()
  const headContent = useMemo(() => (spec.head ? spec.head(() => model.current.get()) : null), [model, spec])
  const close = useCallback(() => model.showAside(spec.id, false), [model, spec.id])

  return (
    <>
      <Bar
        style={
          surface === 'panel'
            ? { borderBottom: `1px solid ${tokens.borderColor}`, paddingLeft: 16 }
            : { height: 40, paddingLeft: 6, paddingRight: 6 }
        }
      >
        <div style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 8 }}>
          {spec.head ? (
            <HybridNode value={headContent} />
          ) : (
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14, fontWeight: 600, color: tokens.color }}>
              {spec.label}
            </span>
          )}
        </div>
        <CloseBtn model={model} title={`Close ${spec.label}`} onClick={close} />
      </Bar>
      <ProjectRow model={model} surface={surface} />
    </>
  )
}

function AsidePopover({ model, anchorRef }: { model: Model; anchorRef: React.RefObject<HTMLDivElement | null> }) {
  const { tokens } = useSandTheme()
  const spec = useSignal(model.openPop)
  const height = useSignal(model.height)

  useEffect(() => {
    if (!spec) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-menu-layer], [data-dropdown-layer]')) return
      if (!anchorRef.current?.contains(target as Node)) model.showAside(spec.id, false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [anchorRef, model, spec])

  if (!spec) return null

  return (
    <div
      aria-label={spec.label}
      data-part="aside"
      className="ui-panel"
      style={{
        position: 'absolute',
        top: '100%',
        right: 0,
        marginTop: 4,
        zIndex: Z_STICKY,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'auto',
        backgroundColor: tokens.backgroundStrong,
        padding: 8,
        width: '19rem',
        maxHeight: Math.max(height - 64, 160),
        boxShadow: '0 20px 25px -5px rgba(0,0,0,0.35), 0 8px 10px -6px rgba(0,0,0,0.3)',
        borderRadius: 8,
        border: `1px solid ${tokens.borderColor}`,
      }}
    >
      <AsideHead model={model} spec={spec} surface="card" />
      <AsideContent model={model} spec={spec} />
    </div>
  )
}

export function AsideCard({ model }: { model: Model }) {
  const { tokens } = useSandTheme()
  const spec = useSignal(model.openCard)
  if (!spec) return null

  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 48,
        bottom: 12,
        zIndex: Z_STICKY,
        pointerEvents: 'none',
        display: 'flex',
        justifyContent: 'flex-end',
        paddingRight: 12,
      }}
    >
      <div
        aria-label={spec.label}
        data-part="aside"
        className="ui-panel"
        style={{
          pointerEvents: 'auto',
          display: 'flex',
          maxHeight: '100%',
          flexDirection: 'column',
          alignSelf: 'flex-start',
          backgroundColor: tokens.backgroundStrong,
          padding: 8,
          width: '19rem',
          boxShadow: '0 20px 25px -5px rgba(0,0,0,0.35), 0 8px 10px -6px rgba(0,0,0,0.3)',
          borderRadius: 8,
          border: `1px solid ${tokens.borderColor}`,
        }}
      >
        <AsideHead model={model} spec={spec} surface="card" />
        <AsideContent model={model} spec={spec} />
      </div>
    </div>
  )
}

export function AsidePanel({ model }: { model: Model }) {
  const { tokens } = useSandTheme()
  const spec = useSignal(model.openPanel)
  if (!spec) return null

  return (
    <div
      aria-label={spec.label}
      data-part="aside"
      style={{
        display: 'flex',
        minHeight: 0,
        minWidth: 0,
        flexShrink: 0,
        flexDirection: 'column',
        backgroundColor: tokens.backgroundStrong,
        borderLeft: `1px solid ${tokens.borderColor}`,
        width: PANEL_WIDTH,
      }}
    >
      <AsideHead model={model} spec={spec} surface="panel" />
      <AsideContent model={model} spec={spec} />
    </div>
  )
}

export function AsideDrawer({ model }: { model: Model }) {
  const { tokens } = useSandTheme()
  const spec = useSignal(model.openDrawer)
  if (!spec) return null

  return (
    <div
      aria-label={spec.label}
      data-part="aside"
      style={{
        display: 'flex',
        height: 256,
        minHeight: 0,
        minWidth: 0,
        flexShrink: 0,
        flexDirection: 'column',
        backgroundColor: tokens.backgroundStrong,
        borderTop: `1px solid ${tokens.borderColor}`,
      }}
    >
      <AsideHead model={model} spec={spec} surface="panel" />
      <AsideContent model={model} spec={spec} />
    </div>
  )
}

export function PhoneCard({ model }: { model: Model }) {
  const { tokens } = useSandTheme()
  const spec = useSignal(model.phoneCard)
  const height = useSignal(model.height)
  const [dragY, setDragY] = useState(0)
  const dragStartRef = useRef<number | null>(null)

  useEffect(() => {
    if (!spec) return
    const close = () => model.showAside(spec.id, false)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !model.kit.hasOpenLayer() && !hasOpenLayer()) close()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [model, spec])

  if (!spec) return null

  const close = () => model.showAside(spec.id, false)

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: Z_STICKY,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        backgroundColor: 'rgba(20, 20, 20, 0.75)',
      }}
    >
      <div style={{ minHeight: 0, flex: 1 }} onClick={close} />
      <div
        aria-label={spec.label}
        data-part="aside"
        className="ui-panel"
        style={{
          display: 'flex',
          maxHeight: Math.max(height - 56, 200),
          flexDirection: 'column',
          borderTopLeftRadius: 12,
          borderTopRightRadius: 12,
          backgroundColor: tokens.backgroundStrong,
          paddingLeft: 8,
          paddingRight: 8,
          paddingTop: 4,
          paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
          boxShadow: '0 20px 25px -5px rgba(0,0,0,0.4)',
          transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
        }}
      >
        <div
          style={{ display: 'flex', height: 24, flexShrink: 0, cursor: 'grab', alignItems: 'center', justifyContent: 'center', touchAction: 'none' }}
          onPointerDown={event => {
            dragStartRef.current = event.clientY
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={event => {
            if (dragStartRef.current === null) return
            setDragY(Math.max(0, event.clientY - dragStartRef.current))
          }}
          onPointerUp={() => {
            if (dragStartRef.current === null) return
            dragStartRef.current = null
            if (dragY > 80) close()
            setDragY(0)
          }}
        >
          <div style={{ height: 4, width: 36, borderRadius: 9999, backgroundColor: tokens.borderColor }} />
        </div>
        <AsideHead model={model} spec={spec} surface="card" />
        <AsideContent model={model} spec={spec} />
      </div>
    </div>
  )
}

export function AsideScreen({ model, spec }: { model: Model; spec: AnyAside }) {
  return (
    <div aria-label={spec.label} data-part="aside" style={{ display: 'flex', minHeight: 0, minWidth: 0, flex: 1, flexDirection: 'column' }}>
      <AsideHead model={model} spec={spec} surface="panel" />
      <div style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column', paddingLeft: 8, paddingRight: 8, paddingBottom: 16 }}>
        <AsideContent model={model} spec={spec} />
      </div>
    </div>
  )
}

export { DomNode }
