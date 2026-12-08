import { cliCommands } from '@sand/cli-commands/contract'
import { definePlugin } from 'drydock'

export default definePlugin({
  name: 'cli-release',
  description: 'The sand release-assets command: writes the core bundle, its stamp, the add-on files and their catalog for a GitHub release',
  inject: { cliCommands },
  apply(ctx) {
    ctx.effect(() =>
      ctx.cliCommands.register({
        name: 'release-assets',
        summary: 'write the release files for a GitHub release into a folder',
        usage: 'sand release-assets <folder> [--tag <tag>] [--name <name>]    write sand.tar.gz, sand-build.json, sand-release.json, the add-on files and sand-addons.json for a GitHub release into a folder',
        options: {
          tag: { type: 'string', help: 'sand release-assets: release tag to record in sand-release.json' },
          name: { type: 'string', help: 'sand release-assets: release title to record in sand-release.json' },
        },
        run: async (args, values) =>
          (await import('./release')).releaseAssets(args, {
            tag: typeof values.tag === 'string' ? values.tag : undefined,
            name: typeof values.name === 'string' ? values.name : undefined,
          }),
      }),
    )
  },
})
