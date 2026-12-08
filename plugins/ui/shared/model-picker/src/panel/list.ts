import type { SourceInfo } from '@sand/accounts/contract'
import { favouritesOf } from '../models'
import { derive, div, dynamicChild, effect, h2, type Child } from '@vaakx-dev/vrui'
import { modelRow } from './rows'
import type { Scene } from './scene'
import { findModels } from './search'
import { sourceTitle } from './source'
import { FAVOURITES, type View } from './view'

const sectionHead = (...children: Child[]) =>
  h2({ class: 'ui-section-head flex min-w-0 items-center gap-2 px-2 pt-3 pb-2 text-neutral-400 first:pt-1.5' }, ...children)

const empty = ({ kit, openSettings }: Scene, text: string, link?: string) =>
  div({ class: 'px-2' }, kit.emptyState({ text, action: link && openSettings ? { label: link, run: openSettings } : undefined }))

const sourceList = (scene: Scene, source: SourceInfo) => {
  const { errorState } = scene.kit
  const models = scene.models.filter(model => model.source === source.id)
  return [
    sectionHead(scene.pcDot(source), sourceTitle(source, scene.offline(source))),
    models.map(model => modelRow(model, scene)),
    scene.offline(source) && empty(scene, `${source.via} is offline. Its models come back when it does.`),
    source.error && errorState({ surface: 'raised', text: `Couldn't list the models: ${source.error}`, retry: () => scene.refresh(source) }),
    !models.length && !source.error && empty(scene, source.total ? 'All models are hidden.' : 'No models yet.', source.total ? 'Choose models in Settings' : undefined),
  ]
}

const favouriteList = (scene: Scene) => {
  const favourites = favouritesOf(scene.models)
  return [
    sectionHead('Favourites'),
    favourites.map(model => modelRow(model, scene, true)),
    !favourites.length && empty(scene, 'No favourites yet.', 'Star models in Settings'),
  ]
}

const searchList = (scene: Scene, query: string) => {
  const found = findModels(scene, query)
  return found.length ? found.map(model => modelRow(model, scene, true)) : empty(scene, 'No matches.')
}

const content = (scene: Scene, at: string, query: string) => {
  if (query.trim()) return searchList(scene, query)
  const source = at === FAVOURITES ? undefined : scene.sources.find(known => known.id === at)
  return source ? sourceList(scene, source) : favouriteList(scene)
}

export const modelList = (scene: Scene, view: View) => {
  const place = derive(() => ({ at: view.at.get(), query: view.query.get() }))
  const keepScroll = (node: HTMLElement) =>
    effect(() => {
      const { at, query } = place.get()
      if (`${at}\n${query}` !== view.place) {
        view.place = `${at}\n${query}`
        view.scroll = 0
      }
      node.scrollTop = view.scroll
    })
  return div(
    {
      class: 'min-w-0 flex-1 overflow-auto',
      onScroll: ({ target }) => {
        if (target instanceof HTMLElement) view.scroll = target.scrollTop
      },
      onMount: keepScroll,
    },
    dynamicChild(place, ({ at, query }) => div({ class: 'flex flex-col' }, content(scene, at, query))),
  )
}
