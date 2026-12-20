import { apiKeys } from '@sand/accounts/contract'
import { sandConfig } from '@sand/config/contract'
import { ledger } from '@sand/ledger/contract'
import { paths } from '@sand/paths/contract'
import { pageLeft, server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { defaultCloudModel, destinations, helloVoice, voiceCleanup, voiceDictionary, voiceChanged, voiceCancel, voiceChunk, voiceFinish, voicePartial, voiceStart, voiceState, voiceUse } from '../contract'
import { modelIds } from '../models'
import { workletPath } from '../audio'
import { dictionary } from './dictionary'
import { collector } from './vocabulary'
import { worklet } from './worklet'
import { createVoice } from './voice'

const TABLE = ['plugins', 'voice']

export default definePlugin({
  name: 'voice',
  description: 'Turns speech recorded in the composer into text, on this PC or with the OpenAI key from Accounts. Off until the user chooses one',
  inject: { paths, sandConfig, ledger },
  config: z
    .object({ cleanupUrl: z.string().optional(), cleanupModel: z.string().optional(), localModel: z.enum(modelIds).optional(), destination: z.enum(destinations).default('off'), model: z.string().min(1).default(defaultCloudModel) })
    .default({ destination: 'off', model: defaultCloudModel }),
  async apply(ctx, settings) {
    const words = dictionary(ctx.ledger)
    const voice = await createVoice({
      vocabulary: collector(ctx),
      dictionary: words.entries,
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
            found.handle(voiceDictionary, words.change),
            found.handle(voiceCleanup, voice.configure),
            found.handle(voiceUse, choice => voice.use(choice)),
            found.handle(voiceStart, (input, caller) => voice.start(caller, input, result => found.tell(caller, voicePartial, result))),
            found.handle(voiceChunk, ({ id, index, pcm }, caller) => voice.stream(caller, id).chunk(index, pcm)),
            found.handle(voiceFinish, ({ id, chunks }, caller) => voice.finish(caller, id, chunks)),
            found.handle(voiceCancel, ({ id }, caller) => voice.cancel(caller, 'cancel', id)),
          )
        : undefined,
    )
  },
})
