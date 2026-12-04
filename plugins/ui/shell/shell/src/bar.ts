import { header, type Child, type ClassValue } from '@vaakx-dev/vrui'

export const bar = (extra: ClassValue, ...children: Child[]) =>
  header({ 'data-part': 'header', class: ['flex h-12 min-w-0 shrink-0 items-center gap-1 px-2', extra] }, ...children)
