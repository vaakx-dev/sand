import type { ModelInfo, SourceInfo } from '@sand/accounts/contract'
import { useComputed, useSignal } from '@sand/reactive'
import { DomBridge, EmptyState, HybridNode, Input, Switch, mountReact, useSandTheme } from '@sand/ui'
import { foldText } from '@sand/util'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { PanelOptions, PickerTarget } from '../contract'
import type { Picker } from '../deps'
import { favouritesOf, sourceName } from '../models'
import { readScene, type Scene } from './scene'
import { sourceDetail, sourceTitle } from './source'
import { FAVOURITES, goTo, openView, type View } from './view'

function KitEl({ build }: { build: () => HTMLElement }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      const el = build()
      container.appendChild(el)
      return () => el.remove()
    },
    [build],
  )
  return <DomBridge mount={mount} style={{ display: 'contents' }} />
}

const findModels = (scene: Scene, rawQuery: string) => {
  const words = foldText(rawQuery).split(/\s+/).filter(Boolean)
  const visible = scene.models.filter(model => !model.hidden)
  if (!words.length) return visible
  return visible.filter(model => {
    const src = scene.source(model)
    const haystack = foldText([model.label, model.name ?? '', model.id, src?.label ?? '', src?.via ?? ''].join(' '))
    return words.every(word => haystack.includes(word))
  })
}

function RailButton({
  id,
  title,
  glyph,
  selected,
  dim,
  fresh,
  onSelect,
}: {
  id: string
  title: string
  glyph: () => HTMLElement
  selected: boolean
  dim?: boolean
  fresh?: boolean
  onSelect: () => void
}) {
  const { tokens } = useSandTheme()
  return (
    <button
      type="button"
      role="tab"
      data-focus={`tab:${id}`}
      title={title}
      aria-label={title}
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      style={{
        position: 'relative',
        display: 'inline-flex',
        height: 32,
        width: 32,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        border: 'none',
        cursor: 'pointer',
        backgroundColor: selected ? tokens.backgroundHover : 'transparent',
        color: selected ? tokens.color : tokens.colorMuted,
        opacity: dim ? 0.5 : 1,
        filter: dim ? 'grayscale(1)' : undefined,
      }}
      onClick={onSelect}
    >
      <KitEl build={glyph} />
      {fresh ? (
        <span style={{ position: 'absolute', top: 4, right: 4, width: 6, height: 6, borderRadius: 9999, backgroundColor: tokens.accentBg }} />
      ) : null}
    </button>
  )
}

function SourceRail({ scene, view }: { scene: Scene; view: View }) {
  const query = useSignal(view.query)
  const at = useSignal(view.at)
  const local = scene.sources.filter(source => !source.via)
  const remote = scene.sources.filter(source => source.via)
  const starGlyph = useCallback(() => scene.kit.icon('star', 'md'), [scene.kit])

  return (
    <div
      role="tablist"
      aria-label="Model sources"
      aria-orientation="vertical"
      style={{
        display: 'flex',
        flexShrink: 0,
        flexDirection: 'column',
        alignItems: 'center',
        gap: 4,
        overflowY: 'auto',
        paddingRight: 8,
      }}
    >
      <RailButton
        id={FAVOURITES}
        title="Favourites"
        glyph={starGlyph}
        selected={!query && at === FAVOURITES}
        onSelect={() => goTo(view, FAVOURITES)}
      />
      {local.length > 0 ? <div aria-hidden="true" style={{ height: 6, flexShrink: 0 }} /> : null}
      {local.map(source => {
        const offline = scene.offline(source)
        return (
          <RailButton
            key={source.id}
            id={source.id}
            title={sourceTitle(source, offline)}
            glyph={() => scene.kit.modelLogo(source.provider, 16)}
            selected={!query && at === source.id}
            dim={offline}
            fresh={source.fresh > 0}
            onSelect={() => goTo(view, source.id)}
          />
        )
      })}
      {remote.length > 0 ? <div aria-hidden="true" style={{ height: 6, flexShrink: 0 }} /> : null}
      {remote.map(source => {
        const offline = scene.offline(source)
        return (
          <RailButton
            key={source.id}
            id={source.id}
            title={sourceTitle(source, offline)}
            glyph={() => scene.kit.modelLogo(source.provider, 16)}
            selected={!query && at === source.id}
            dim={offline}
            fresh={source.fresh > 0}
            onSelect={() => goTo(view, source.id)}
          />
        )
      })}
    </div>
  )
}

function ModelRow({ scene, model, showSource }: { scene: Scene; model: ModelInfo; showSource: boolean }) {
  const { tokens } = useSandTheme()
  const src = scene.source(model)
  const offline = scene.offline(src)
  const chosen = scene.shown.model === model.id
  const badge = scene.target.badge?.(model)
  const buildLogo = useCallback(() => scene.kit.modelLogo(model.provider, 14), [scene.kit, model.provider])

  return (
    <button
      type="button"
      disabled={offline}
      style={{
        display: 'flex',
        width: '100%',
        alignItems: 'center',
        gap: 8,
        padding: '6px 8px',
        borderRadius: 6,
        border: 'none',
        cursor: offline ? 'default' : 'pointer',
        textAlign: 'left',
        opacity: offline ? 0.5 : 1,
        backgroundColor: chosen ? tokens.backgroundHover : 'transparent',
        color: tokens.color,
        fontSize: 13,
      }}
      onClick={() => scene.pick(model)}
      onContextMenu={event => {
        event.preventDefault()
        scene.menu.openBelow(event.nativeEvent, () => scene.menuOf(model))
      }}
    >
      {showSource ? (
        <span style={{ display: 'inline-flex', flexShrink: 0 }}>
          <KitEl build={buildLogo} />
        </span>
      ) : null}
      <div style={{ display: 'flex', minWidth: 0, flex: 1, flexDirection: 'column', gap: 1 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: chosen ? 600 : 400 }}>
          {model.label}
        </span>
        {showSource && src ? (
          <span style={{ fontSize: 11, color: tokens.colorMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {sourceName(src)}
          </span>
        ) : null}
      </div>
      {badge ? <HybridNode value={badge} /> : null}
      {chosen ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={tokens.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      ) : null}
    </button>
  )
}

function ModelListView({ scene, view }: { scene: Scene; view: View }) {
  const { tokens } = useSandTheme()
  const query = useSignal(view.query)
  const at = useSignal(view.at)

  const trimmed = query.trim()
  const activeSource: SourceInfo | undefined = !trimmed && at !== FAVOURITES ? scene.sources.find(s => s.id === at) : undefined

  const items: ModelInfo[] = useMemo(() => {
    if (trimmed) return findModels(scene, trimmed)
    if (at === FAVOURITES) return favouritesOf(scene.models)
    return scene.models.filter(model => !model.hidden && model.source === at)
  }, [trimmed, at, scene])

  return (
    <div style={{ display: 'flex', minHeight: 0, minWidth: 0, flex: 1, flexDirection: 'column', borderLeft: `1px solid ${tokens.borderColor}`, paddingLeft: 8 }}>
      {activeSource ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: '2px 8px 6px 8px' }}>
          <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: tokens.color }}>{activeSource.label}</span>
            <span style={{ fontSize: 11, color: tokens.colorMuted }}>{sourceDetail(activeSource)}</span>
          </div>
          {scene.openSettings ? (
            <button
              type="button"
              style={{
                border: 'none',
                backgroundColor: 'transparent',
                color: tokens.colorMuted,
                fontSize: 11,
                cursor: 'pointer',
                padding: '2px 6px',
                borderRadius: 4,
              }}
              onClick={scene.openSettings}
            >
              Manage
            </button>
          ) : null}
        </div>
      ) : null}
      <div style={{ display: 'flex', minHeight: 0, flex: 1, flexDirection: 'column', overflowY: 'auto', gap: 1 }}>
        {items.map(model => (
          <ModelRow key={model.id} scene={scene} model={model} showSource={Boolean(trimmed) || at === FAVOURITES} />
        ))}
        {items.length === 0 ? (
          <div style={{ padding: 12 }}>
            <EmptyState
              title={
                trimmed
                  ? 'No matching models.'
                  : at === FAVOURITES
                    ? 'No favourite models yet.'
                    : 'No models in this source.'
              }
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}

function EffortBar({ picker, scene, flash }: { picker: Picker; scene: Scene; flash: boolean }) {
  const { tokens } = useSandTheme()
  const groupRef = useRef<HTMLDivElement | null>(null)
  const model = picker.ctx.models.info(scene.shown.model)
  const efforts = picker.ctx.models.efforts()

  useEffect(() => {
    if (flash) groupRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
  }, [flash])

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label="Effort"
      style={{
        marginTop: 8,
        display: 'flex',
        flexWrap: 'nowrap',
        alignItems: 'center',
        gap: 2,
        padding: 3,
        borderRadius: 6,
        backgroundColor: tokens.background,
        border: `1px solid ${tokens.borderColor}`,
      }}
    >
      {efforts.map(level => {
        const disabled = !scene.shown.supportsEffort || !model?.efforts.includes(level.id)
        const checked = scene.shown.effort === level.id
        return (
          <button
            key={level.id}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={disabled}
            title={level.id === model?.defaultEffort ? `${level.label} is the model default` : undefined}
            style={{
              flex: 1,
              minWidth: 0,
              height: 26,
              padding: '0 4px',
              borderRadius: 4,
              border: 'none',
              cursor: disabled ? 'default' : 'pointer',
              fontSize: 11,
              fontWeight: checked ? 600 : 400,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              backgroundColor: checked ? tokens.backgroundHover : 'transparent',
              color: disabled ? tokens.colorSubtle : checked ? tokens.color : tokens.colorMuted,
              opacity: disabled ? 0.45 : 1,
            }}
            onClick={() => scene.target.set({ effort: level.id })}
          >
            {level.label}
          </button>
        )
      })}
    </div>
  )
}

export function ModelPanelView({
  picker,
  target,
  close,
  flash = false,
}: {
  picker: Picker
  target: PickerTarget
  close: () => void
  flash?: boolean
}) {
  const { tokens } = useSandTheme()
  const view = useMemo(() => openView(picker.ctx, target), [picker.ctx, target])
  const query = useSignal(view.query)

  useEffect(() => {
    picker.pcs.refresh()
  }, [picker.pcs])

  const sceneKey = useComputed(
    () => `${picker.changes.version.get()}:${picker.pcs.key()}:${JSON.stringify(target.shown())}:${target.key?.() ?? ''}`,
  )
  const scene = useMemo(() => readScene(picker, target, view, close), [picker, target, view, close, sceneKey])
  const menuEl = useCallback(() => view.menu.view(), [view.menu])

  const pickFirst = () => {
    if (!scene) return
    const first = findModels(scene, view.query.get()).find(model => !scene.offline(scene.source(model)))
    if (first) scene.pick(first)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
      <Input
        placeholder="Search all models"
        value={query}
        onChange={event => view.query.set(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault()
            pickFirst()
          }
        }}
      />
      {scene ? (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', maxHeight: 280, minHeight: 0 }}>
            <SourceRail scene={scene} view={view} />
            <ModelListView scene={scene} view={view} />
          </div>
          <EffortBar picker={picker} scene={scene} flash={flash} />
          <div
            style={{
              marginTop: 6,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '4px 8px',
            }}
          >
            <span style={{ fontSize: 13, color: scene.shown.supportsFast ? tokens.color : tokens.colorMuted }}>Fast mode</span>
            <Switch
              checked={scene.shown.speed === 'fast'}
              disabled={!scene.shown.supportsFast}
              label="Fast mode"
              onCheckedChange={next => scene.target.set({ speed: next ? 'fast' : 'normal' })}
            />
          </div>
          {target.extra ? <HybridNode value={target.extra()} /> : null}
        </div>
      ) : null}
      <KitEl build={menuEl} />
    </div>
  )
}

export const modelPanel = (picker: Picker, target: PickerTarget, close: () => void, { flash = false }: PanelOptions = {}): HTMLElement => {
  const host = document.createElement('div')
  host.style.display = 'contents'
  mountReact(<ModelPanelView picker={picker} target={target} close={close} flash={flash} />, host, { withProvider: false })
  return host
}
