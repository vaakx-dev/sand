import { onIntent } from '@sand/reactive'
import { div } from '@vaakx-dev/vrui'
import type { Ui } from '../ui'
import { agentsSection } from './agents/section'
import { pcsSection } from './pcs/section'
import { phonesSection } from './phones/section'
import { requestsSection } from './requests'
import { thisPcSections } from './this-pc'

const prefetchSheets = ({ prefetch }: Ui['open']) => {
  prefetch.sheet()
  prefetch.why()
}

export const devicesPage = (ui: Ui) => {
  ui.data.refresh()
  return div({ class: 'flex flex-col gap-6', ...onIntent(() => prefetchSheets(ui.open)) }, requestsSection(ui), pcsSection(ui), phonesSection(ui), agentsSection(ui), ...thisPcSections(ui))
}
