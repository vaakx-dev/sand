import { wire, wireHello } from '@sand/devices-contract'
import { markdown } from '@sand/markdown/contract'
import { panel } from '@sand/panel/contract'
import { sig } from '@sand/reactive'
import type { SandThemeMode } from '@sand/ui'
import { kit } from '@sand/ui-kit/contract'
import { shell } from '@sand/ui-shell/contract'
import { type Theme, theme } from '@sand/ui-theme/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import {
  type FileFormat,
  type FileViewer,
  fileUrl,
  fileViewer,
  filesChanged,
  filesFind,
  filesShow,
  filesStream,
  formatAddons,
  type FoundFile,
  type OpenFile,
} from '../contract'
import { builtinFormats, textFormat } from './builtin'
import { formatRegistry } from './formats'
import { linkFor } from './link'
import { fileLike, isFileTarget } from './mention'
import { pictureStage } from './picture'
import { openFiles } from './state'
import { FileTabView, RenderedFile } from './view'

const TAB = 'file'

const ADDON_EXTENSIONS = new Set(Object.values(formatAddons).flatMap(addon => addon.extensions))

const besideFile = (path: string, target: string) => (/^(?:[\\/~]|[a-z]:)/i.test(target) ? target : `${path.replace(/[^\\/]*$/, '')}${target}`)

const modeOf = (found: Theme | undefined): SandThemeMode => (found?.mode === 'light' ? 'light' : 'dark')

export default definePlugin({
  name: 'file-viewer-web',
  description: "Opens the files a thread mentions in the side panel's File tab with lazy format renderers for archives, documents, fonts, TIFF, notebooks, Office, PDF, and SQLite",
  inject: { wire, kit, panel, shell },
  apply(ctx) {
    const themeMode = sig<SandThemeMode>(modeOf(ctx.get(theme)))
    ctx.watch(theme, found => themeMode.set(modeOf(found)))

    const parts = { kit: ctx.kit, markdown: () => ctx.get(markdown) }
    const formats = formatRegistry(textFormat(parts))
    const files = openFiles((thread, mention) => ctx.wire.call(filesFind, { thread, mention }))

    const open = (thread: string, mention: string) => {
      void files.open(thread, mention)
      ctx.panel.show(TAB)
    }

    const download = async (file: FoundFile) => {
      const response = await ctx.wire.fetch(fileUrl(file))
      if (!response.ok) throw new Error(`the server answered ${response.status}`)
      return response.blob()
    }

    const opened = (thread: string, file: FoundFile): OpenFile => {
      let loading: Promise<Blob> | undefined
      const blob = () => (loading ??= download(file))
      return {
        ...file,
        blob,
        source: () => ctx.wire.call(filesStream, { path: file.path }),
        bytes: async () => (await blob()).bytes(),
        content: async () => (await blob()).text(),
        link: (target, label) => (isFileTarget(target) ? linkFor(ctx.kit, label, target, () => open(thread, besideFile(file.path, target))) : undefined),
      }
    }

    const viewer: FileViewer = {
      open,
      files: thread => ({
        link: (target, label) => (isFileTarget(target) ? linkFor(ctx.kit, label, target, () => open(thread, target)) : undefined),
        mention: (text, label) => (fileLike(text, ext => formats.known(ext) || ADDON_EXTENSIONS.has(ext)) ? linkFor(ctx.kit, [label], text, () => open(thread, text)) : undefined),
      }),
      format: formats.add,
      render: file => <RenderedFile ctx={ctx} formats={formats} file={file} />,
      picture: pictureStage,
    }

    const lazyFormats: FileFormat[] = [
      {
        id: 'archives',
        extensions: formatAddons['file-archives'].extensions,
        render: async file => (await import('./formats/archives/view')).archiveView({ viewer, file }),
      },
      {
        id: 'documents',
        extensions: formatAddons['file-documents'].extensions,
        render: async file => (await import('./formats/documents/render')).renderDocument(ctx.kit, file),
      },
      {
        id: 'fonts',
        extensions: formatAddons['file-fonts'].extensions,
        render: async file => (await import('./formats/fonts/specimen')).fileSpecimen(file),
      },
      {
        id: 'tiff',
        extensions: formatAddons['file-images'].extensions,
        render: async file => (await import('./formats/images/view')).renderTiff(viewer, file),
      },
      {
        id: 'notebooks',
        extensions: formatAddons['file-notebooks'].extensions,
        render: async file => (await import('./formats/notebooks/view')).notebookView({ kit: ctx.kit, markdown: ctx.get(markdown) }, file),
      },
      {
        id: 'office',
        extensions: formatAddons['file-office'].extensions,
        render: async file => (await import('./formats/office/render')).renderOffice(ctx.kit, file),
      },
      {
        id: 'pdf',
        extensions: formatAddons['file-pdf'].extensions,
        render: async file => (await import('./formats/pdf/view')).pdfView(file),
      },
      {
        id: 'sqlite',
        extensions: formatAddons['file-sqlite'].extensions,
        render: async file => (await import('./formats/sqlite/view')).databaseView(file),
      },
    ]

    ctx.effect(() => joinDisposers(...builtinFormats(parts).map(formats.add), ...lazyFormats.map(formats.add)))
    ctx.on(wireHello, files.reopen)
    if (ctx.wire.ready()) files.reopen()
    ctx.provide(fileViewer, viewer)
    ctx.effect(() =>
      ctx.panel.tab({
        id: TAB,
        label: 'File',
        icon: 'file-text',
        order: 30,
        shows: subject => Boolean(files.of(subject.session)),
        render: subject => (
          <FileTabView
            parts={{ ctx, shell: ctx.shell, themeMode, formats, files, opened }}
            where={{ thread: () => subject().session, cwd: () => subject().cwd }}
          />
        ),
      }),
    )
    ctx.effect(() => ctx.wire.on(filesShow, ({ thread, path }) => open(thread, path)))
    ctx.effect(() => ctx.wire.on(filesChanged, files.changed))
  },
})
