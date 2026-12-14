import { sessions as sessionsService, type Sessions } from '@sand/chats/contract'
import { server as serverService } from '@sand/server/contract'
import { tools } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import { createTokens, libraryFiles } from '@sand/util/host'
import { definePlugin } from 'drydock'
import { homedir } from 'node:os'
import {
  decoderRoute,
  fileRoute,
  filesChanged,
  filesFind,
  filesShow,
  filesStream,
  fileStreamRoute,
  type Found,
  pdfAssetsRoute,
  sqliteRoute,
} from '../contract'
import { follower } from './follow'
import { describe } from './found'
import { trailOf } from './history'
import { decoderResponse } from './images/build'
import { locate } from './locate'
import { fileResponse, isFile, streamLink, streamResponse } from './route'
import { showTool } from './tool'

const PDF_SERVED = ['build/pdf.worker.min.mjs', 'cmaps/*.bcmap', 'standard_fonts/*.{pfb,ttf}', 'wasm/*.{wasm,js}', 'iccs/*.icc']
const SQLITE_SERVED = ['dist/worker.sql-wasm.js', 'dist/sql-wasm.wasm']

const finder = (sessions: () => Sessions | undefined) => async (thread: string, mention: string, cwd?: string) => {
  const session = sessions()?.open(thread)
  const folder = cwd ?? session?.cwd ?? homedir()
  const path = await locate({ mention, cwd: folder, trail: trailOf(session?.path() ?? [], folder) })
  return path ? describe(path) : undefined
}

export default definePlugin({
  name: 'file-viewer',
  description: 'Finds the files a thread mentions, serves them and format assets to the page, follows their changes and lets agents open them in the viewer',
  inject: { tools },
  apply(ctx) {
    const find = finder(() => ctx.get(sessionsService))
    const tokens = createTokens(crypto.getRandomValues(new Uint8Array(32)))
    const followed = follower(path => void describe(path).then(file => ctx.get(serverService)?.broadcast(filesChanged, file), () => undefined))
    ctx.effect(() => followed.close)

    const respondTiff = decoderResponse()
    const respondPdf = libraryFiles({ route: pdfAssetsRoute, library: 'pdfjs-dist', files: PDF_SERVED, from: import.meta.dir })
    const respondSqlite = libraryFiles({ route: sqliteRoute, library: 'sql.js', files: SQLITE_SERVED, from: import.meta.dir })

    const found = async ({ thread, mention }: { thread: string; mention: string }): Promise<Found> => {
      const file = await find(thread, mention)
      if (!file) return { missing: mention }
      followed.follow(file.path)
      return { file }
    }

    const stream = async ({ path }: { path: string }) => {
      if (!(await isFile(path))) throw new Error(`There is no file at ${path}`)
      return streamLink(tokens, path)
    }

    const show = async (thread: string, cwd: string, mention: string) => {
      const file = await find(thread, mention, cwd)
      if (!file) throw new Error(`There is no file at ${mention}`)
      const server = ctx.get(serverService)
      if (!server?.pages()) return `${file.name} is ready, but no page is open to show it in`
      server.broadcast(filesShow, { thread, path: file.path })
      return `Opened ${file.name} in the file viewer`
    }

    ctx.effect(() => ctx.tools.group({ name: 'files', label: 'File viewer', summary: "open a file in the user's file viewer", load: 'on-demand' }))
    ctx.effect(() => ctx.tools.register(showTool(show)))
    ctx.watch(serverService, server =>
      server
        ? joinDisposers(
            server.handle(filesFind, found),
            server.handle(filesStream, stream),
            server.route(fileRoute, fileResponse),
            server.route(fileStreamRoute, streamResponse(tokens), { public: true }),
            server.route(decoderRoute, respondTiff, { public: true }),
            server.route(pdfAssetsRoute, respondPdf, { public: true }),
            server.route(sqliteRoute, respondSqlite, { public: true }),
          )
        : undefined,
    )
  },
})
