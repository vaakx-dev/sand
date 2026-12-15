import type { Theme } from '@sand/ui-theme/contract'
import { rootRule } from '../page/tokens'

export const themeCss = ({ palette, mode }: Theme) => rootRule(palette, mode)
