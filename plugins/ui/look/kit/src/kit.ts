import { hasOpenLayer, statusLabel } from '@sand/ui'
import {
  backButton,
  closeButton,
  floatButton,
  iconButton,
  linkButton,
  plainButton,
  primaryAction,
  quietButton,
  quoteButton,
  roundButton,
  secondaryAction,
  toggleSwitch,
} from './buttons/button'
import { copyButton } from './buttons/copy'
import { codeBlock, fold } from './code/code-block'
import { confirm, confirmButton, contextMenu } from './context-menu/menu'
import { errorText, field, searchField, textArea, textInput } from './fields/field'
import {
  barTitle,
  countMark,
  groupHeading,
  metaLine,
  monoMeta,
  rowName,
  rowTitle,
  secondaryText,
  sectionHeading,
  shortcutHint,
  textRule,
  titleButton,
} from './heads/text'
import { appIcon, projectIcon } from './icons/avatar'
import { icon } from './icons/lucide'
import { modelLogo, providerColor, providerIcon } from './icons/providers'
import { layer } from './layer'
import { onPressOutside, popupTrigger, pressOpens } from './layers/outside'
import { listbox } from './listbox/model'
import { optionProps } from './listbox/option'
import { age, badge, botFace, checkMark, chevron, dot, elapsed, markerLine, shine, spinner, starMark, statusLine, stepMark } from './marks/marks'
import { stateIcon, statusIcon } from './marks/state-icon'
import { toneText } from './marks/tones'
import { chipPopover, dropdown, popover } from './menus/dropdown'
import { choiceCheck, choiceItem, menuItem, menuSeparator, pickerButton } from './menus/menu-item'
import { copyText } from './page/clipboard'
import { delayed } from './page/delayed'
import { isMac } from './page/platform'
import { style } from './page/style'
import { openTab } from './page/tab'
import { checkRow, expandRow, listRow, pageSection, rowDetail, rowWarning, sectionRow, settingsRow } from './rows/rows'
import { choiceList, segmented } from './rows/settings'
import { branchMeta, cardCaption, cardItem, cardRule, rowBody, workRow } from './rows/work-row'
import { topEdge } from './scroll/edge'
import { firstRowBelow, keepAnchor } from './scroll/end'
import { dockFade, jumpButton, topFade } from './scroll/fade'
import { followEnd } from './scroll/follow'
import {
  bodyColumn,
  deviceCode,
  pageBody,
  pageColumn,
  setupColumn,
  setupFooter,
  setupFrame,
  setupHeading,
  setupNote,
  setupScreen,
  sheetBody,
  sheetFoot,
  sheetStep,
  waitingLine,
} from './setup/setup'
import { banner, emptyState, errorState, loadingState } from './states/states'
import { fitZoom, zoomControls, zoomStage } from './zoom/fit'

export const kit = {
  age,
  appIcon,
  backButton,
  badge,
  banner,
  barTitle,
  bodyColumn,
  botFace,
  branchMeta,
  cardCaption,
  cardItem,
  cardRule,
  checkMark,
  checkRow,
  chevron,
  chipPopover,
  choiceCheck,
  choiceItem,
  choiceList,
  closeButton,
  codeBlock,
  confirm,
  confirmButton,
  contextMenu,
  copyButton,
  copyText,
  countMark,
  delayed,
  deviceCode,
  dockFade,
  dot,
  dropdown,
  elapsed,
  emptyState,
  errorState,
  errorText,
  expandRow,
  field,
  firstRowBelow,
  fitZoom,
  floatButton,
  fold,
  followEnd,
  groupHeading,
  hasOpenLayer,
  icon,
  iconButton,
  isMac,
  jumpButton,
  keepAnchor,
  layer,
  linkButton,
  listRow,
  listbox,
  loadingState,
  markerLine,
  menuItem,
  menuSeparator,
  metaLine,
  modelLogo,
  monoMeta,
  onPressOutside,
  openTab,
  optionProps,
  pageBody,
  pageColumn,
  pageSection,
  pickerButton,
  plainButton,
  popover,
  popupTrigger,
  pressOpens,
  primaryAction,
  projectIcon,
  providerColor,
  providerIcon,
  quietButton,
  quoteButton,
  roundButton,
  rowBody,
  rowDetail,
  rowName,
  rowTitle,
  rowWarning,
  searchField,
  secondaryAction,
  secondaryText,
  sectionHeading,
  sectionRow,
  segmented,
  settingsRow,
  settingsSection: pageSection,
  setupColumn,
  setupFooter,
  setupFrame,
  setupHeading,
  setupNote,
  setupScreen,
  sheetBody,
  sheetFoot,
  sheetStep,
  sheetText: secondaryText,
  shine,
  shortcutHint,
  spinner,
  starMark,
  stateIcon,
  statusIcon,
  statusLine,
  statusLabel,
  stepMark,
  style,
  textArea,
  textInput,
  textRule,
  titleButton,
  toggleSwitch,
  toneText,
  topEdge,
  topFade,
  waitingLine,
  workRow,
  zoomControls,
  zoomStage,
}
