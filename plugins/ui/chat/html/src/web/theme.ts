import { type Theme, themeColors } from '@sand/ui-theme/contract'
import { rootRule } from '../page/tokens'

export const themeCss = ({ palette, mode }: Theme) => rootRule(themeColors(palette), mode)
