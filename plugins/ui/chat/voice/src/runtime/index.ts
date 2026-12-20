import { apiKeys } from '@sand/accounts/contract'
import { sandConfig } from '@sand/config/contract'
import { paths } from '@sand/paths/contract'
import { pageLeft, server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { defaultCloudModel, destinations, helloVoice, voiceChanged, voiceCancel, voiceChunk, voiceFinish, voicePartial, voiceStart, voiceState, voiceUse } from '../contract'
import { modelIds } from '../models'
import { workletPath } from '../audio'
import { worklet } from './worklet'
import { createVoice } from './voice'

const TABLE = ['plugins', 'voice']

export default definePlugin({
  name: 'voice',
  description: 'Turns speech recorded in the composer into text, on this PC or with the OpenAI key from Accounts. Off until the user chooses one',
  inject: { paths, sandConfig },
  config: z
    .object({ localModel: z.enum(modelIds).optional(), destination: z.enum(destinations).default('off'), model: z.string().min(1).default(defaultCloudModel) })
    .default({ destination: 'off', model: defaultCloudModel }),
  async apply(ctx, settings) {
    const voice = await createVoice({
      folder: join(ctx.paths.home, 'voice'),
      settings,
      save: next => ctx.sandConfig.set(TABLE, { ...next }),
      openaiKey: () => ctx.get(apiKeys)?.key('openai'),
      changed: state => ctx.get(server)?.broadcast(voiceChanged, state),
    })
    ctx.effect(() => voice.stop)
    ctx.on(pageLeft, caller => voice.cancel(caller, 'disconnect'))
    ctx.watch(server, found =>
      found
        ? joinDisposers(
            found.route(workletPath, worklet, { public: true }),
            found.hello(helloVoice, () => {
              voice.warm()
              return voice.state()
            }),
            found.handle(voiceState, () => voice.state()),
            found.handle(voiceUse, choice => voice.use(choice)),
            found.handle(voiceStart, ({ id, destination }, caller) => voice.start(caller, id, destination, result => found.tell(caller, voicePartial, result))),
            found.handle(voiceChunk, ({ id, index, pcm }, caller) => voice.stream(caller, id).chunk(index, pcm)),
            found.handle(voiceFinish, ({ id, chunks }, caller) => voice.finish(caller, id, chunks)),
            found.handle(voiceCancel, ({ id }, caller) => voice.cancel(caller, 'cancel', id)),
          )
        : undefined,
    )
  },
})
