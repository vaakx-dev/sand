import { collectScope, onRaf } from '@vaakx-dev/vrui'

export const nextFrame = (run: () => void) => collectScope(() => onRaf(run)).value
