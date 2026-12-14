import type { Kit } from '@sand/ui-kit/contract'

export const starButton = ({ iconButton, starMark }: Kit, label: string, on: boolean | (() => boolean), toggle: () => void) => {
  const text = () => ((typeof on === 'boolean' ? on : on()) ? `Remove ${label} from favourites` : `Add ${label} to favourites`)
  return iconButton({ surface: 'raised', title: text, 'aria-label': text, onClick: toggle }, starMark(on))
}
