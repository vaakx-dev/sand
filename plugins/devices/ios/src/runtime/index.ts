import { hostChannel } from '@sand/host-runtimes/contract'
import { media as mediaService } from '@sand/media/contract'
import { skills as skillsService } from '@sand/skills/contract'
import { tools } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { group, iosTools } from './tools'

const skillDir = join(import.meta.dir, '..', '..', 'skills', 'ios')

export default definePlugin({
  name: 'ios',
  description: 'Xcode Simulators, xcodebuild, semantic UI driving, app controls, and simulator logs',
  inject: { tools },
  apply(ctx) {
    const registered = iosTools({
      host: () => ctx.get(hostChannel),
      putImage: (bytes, mediaType) => ctx.get(mediaService)?.put(bytes, mediaType),
    })
    ctx.effect(() => joinDisposers(ctx.tools.group(group), ...registered.map(tool => ctx.tools.register(tool))))
    ctx.watch(skillsService, skills => skills?.register(skillDir))
  },
})
