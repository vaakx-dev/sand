import { useSignal } from '@sand/reactive'
import { Button, Section, TextArea, useSandTheme } from '@sand/ui'
import { pageParts } from '@sand/ui-shell/contract'
import { useState } from 'react'
import { cssLimit } from '../../contract'
import type { ThemeModel } from '../model'

function CssPageView({ model }: { model: ThemeModel }) {
  const { tokens } = useSandTheme()
  const saved = useSignal(model.saved)
  const savedCss = saved?.css ?? ''
  const [draft, setDraft] = useState(savedCss)
  const changed = draft !== savedCss

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <Section>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12 }}>
          <TextArea
            rows={14}
            value={draft}
            maxLength={cssLimit}
            spellCheck={false}
            aria-label="Custom CSS"
            placeholder="/* Target [data-part=&quot;sidebar&quot;], [data-part=&quot;main&quot;], ... */"
            style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}
            onChange={event => setDraft(event.target.value)}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 12, color: tokens.colorMuted }}>
              {draft.length} / {cssLimit}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              {changed ? (
                <Button size="sm" variant="default" onClick={() => setDraft(savedCss)}>
                  Revert
                </Button>
              ) : null}
              <Button size="sm" variant="primary" disabled={!changed} onClick={() => void model.set({ ...saved, css: draft })}>
                Save
              </Button>
            </div>
          </div>
        </div>
      </Section>

      <Section title="Page parts">
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {Object.entries(pageParts).map(([name, about]) => (
            <div
              key={name}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                padding: '8px 12px',
                borderBottom: `1px solid ${tokens.borderColor}`,
              }}
            >
              <code style={{ fontSize: 12, color: tokens.color }}>{`[data-part="${name}"]`}</code>
              <span style={{ fontSize: 12, color: tokens.colorMuted }}>{about}</span>
            </div>
          ))}
        </div>
        <p style={{ margin: '10px 12px 12px 12px', fontSize: 12, color: tokens.colorMuted }}>
          Colours are CSS variables like var(--vrui-color-accent-500) and var(--vrui-color-neutral-900).
        </p>
      </Section>
    </div>
  )
}

export const cssPage = (model: ThemeModel) => <CssPageView model={model} />
