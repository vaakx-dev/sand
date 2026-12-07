import { notificationField } from '@sand/chats/contract'
import type { NoticeKind } from '@sand/transcript/contract'
import type { Kit } from '@sand/ui-kit/contract'

function threadNotice(kit: Kit, open: (thread: string) => void): NoticeKind {
  return {
    icon: 'bot',
    actions(text) {
      const target = notificationField(text, 'agent') || notificationField(text, 'thread')
      return target && kit.iconButton({ size: 'sm', title: 'Open', 'aria-label': 'Open', onClick: () => open(target) }, kit.icon('right', 'sm'))
    },
  }
}

export { threadNotice }
