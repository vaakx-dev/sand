import { useSandTheme } from '@sand/ui'
import type { OpenFile } from '../../../../contract'
import { boundedBytes } from '../source'
import { type Page, parseRtf } from './parse'

const MAX_RTF_BYTES = 16 * 1024 * 1024

function RtfDocumentView({ pages }: { pages: Page[] }) {
  const { tokens } = useSandTheme()
  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
      {pages.map((page, index) => (
        <section
          key={index}
          style={{
            display: 'flex',
            minWidth: 0,
            flexDirection: 'column',
            gap: 8,
            padding: 16,
            borderTop: index > 0 ? `1px solid ${tokens.borderColor}` : undefined,
          }}
        >
          {pages.length > 1 ? (
            <div style={{ fontSize: 12, color: tokens.colorMuted }}>
              Page {index + 1} of {pages.length}
            </div>
          ) : null}
          <div style={{ fontSize: 14, lineHeight: 1.6, color: tokens.color }}>
            {page.map((paragraph, pIdx) => (
              <p key={pIdx} style={{ margin: '0 0 4px', minHeight: 20, whiteSpace: 'pre-wrap' }}>
                {paragraph.map((run, rIdx) =>
                  run.bold || run.italic || run.underline ? (
                    <span
                      key={rIdx}
                      style={{
                        fontWeight: run.bold ? 600 : undefined,
                        fontStyle: run.italic ? 'italic' : undefined,
                        textDecoration: run.underline ? 'underline' : undefined,
                      }}
                    >
                      {run.text}
                    </span>
                  ) : (
                    run.text
                  ),
                )}
              </p>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

const rtfView = async (file: OpenFile) => {
  const pages = parseRtf(await boundedBytes(file, MAX_RTF_BYTES))
  return <RtfDocumentView pages={pages} />
}

export { rtfView }
