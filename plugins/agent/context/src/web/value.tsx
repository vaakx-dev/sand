import { reactView } from '@sand/web-client/web/contract'
export const valueText = (value: string) => reactView(<p className="text-sm text-neutral-100 wrap-anywhere">{value}</p>)
