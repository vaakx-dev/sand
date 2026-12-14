import { calendars } from '@sand/calendar/contract'
import { connections, eachAccount } from '@sand/connections/contract'
import { definePlugin } from 'drydock'
import { kinds } from './kinds'
import { caldavSource } from './source'
import { feedSource, linkName, linkOf } from './subscription'

const subscriptionKind = 'calendar-link'

export default definePlugin({
  name: 'calendar-caldav',
  description: 'Calendars on CalDAV servers and subscribed .ics links, synced in the background',
  inject: { calendars, connections },
  apply(ctx) {
    for (const { kind, login } of kinds) {
      ctx.effect(() => ctx.connections.kind(kind))
      eachAccount(ctx, ctx.connections, kind.id, {
        start: account => ctx.calendars.provide({ id: account.id, label: account.name, source: caldavSource(login(ctx.connections.values(account.id))) }),
        removed: account => ctx.calendars.forget(account.id),
      })
    }
    ctx.effect(() =>
      ctx.connections.kind({
        id: subscriptionKind,
        label: 'Calendar link (.ics)',
        form: {
          fields: [{ key: 'url', label: 'Calendar link', placeholder: 'https://… or webcal://…' }],
          check: (values, signal) => linkName(linkOf(values.url), signal),
        },
      }),
    )
    eachAccount(ctx, ctx.connections, subscriptionKind, {
      start: account => ctx.calendars.provide({ id: account.id, label: account.name, source: feedSource(linkOf(ctx.connections.values(account.id).url), account.name) }),
      removed: account => ctx.calendars.forget(account.id),
    })
  },
})
