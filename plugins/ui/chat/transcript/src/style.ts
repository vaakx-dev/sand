import { colorVar } from '@vaakx-dev/vrui'

const flash = `::highlight(chat-flash) { background-color: color-mix(in srgb, ${colorVar('accent', 500)} 25%, transparent); color: inherit; }`

const offscreenRows = '@supports (overflow-anchor: auto) { .chat-row { content-visibility: auto; contain-intrinsic-block-size: auto 80px; } }'

const reservedImageBox = `.chat-image-box:not(:has(img)) { display: flex; height: 12rem; width: 18rem; align-items: center; justify-content: center; border-radius: 0.375rem; background-color: color-mix(in srgb, ${colorVar('neutral', 950)} 60%, transparent); }`

export const css = `${flash}\n${offscreenRows}\n${reservedImageBox}`
