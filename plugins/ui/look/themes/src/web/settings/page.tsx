import { useSignal } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import { Button, Section, SettingsRow, useSandTheme } from '@sand/ui'
import type { Theme } from '../../contract'
import type { ThemeModel } from '../model'
import { AppearancePreview, type Appearance } from './preview'

export interface PageLinks {
  css(): void
}

const APPEARANCES: { value: Appearance; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

const lineCount = (css: string | undefined) => (css?.trim() ? css.trim().split('\n').length : 0)
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const appearanceOf = (theme: Theme | null): Appearance => theme?.mode ?? 'system'
const atDefault = (key: string, value: unknown) => value === undefined || (key === 'mode' && value === 'system') || (key === 'css' && !String(value).trim())
const customised = (theme: Theme | null) => Object.entries(theme ?? {}).some(([key, value]) => !atDefault(key, value))

function ThemePageView({ model, links }: { model: ThemeModel; links: PageLinks }) {
  const { tokens } = useSandTheme()
  const current = useSignal(model.saved)
  const appearance = appearanceOf(current)
  const choose = (mode: Appearance) => model.set({ ...current, mode })
  const lines = lineCount(current?.css)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div {...settingMark('theme-appearance')}>
        <Section
          title="Appearance"
          action={
            appearance !== 'system' ? (
              <Button size="sm" variant="ghost" onClick={() => choose('system')}>
                Reset
              </Button>
            ) : undefined
          }
        >
          <div
            role="radiogroup"
            aria-label="Appearance"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 12,
              padding: 12,
            }}
          >
            {APPEARANCES.map(({ value, label }) => {
              const on = appearance === value
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  style={{
                    display: 'flex',
                    minWidth: 0,
                    flexDirection: 'column',
                    gap: 8,
                    padding: 0,
                    border: 'none',
                    backgroundColor: 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                  onClick={() => choose(value)}
                >
                  <div
                    style={{
                      overflow: 'hidden',
                      borderRadius: 8,
                      boxShadow: on ? `0 0 0 2px ${tokens.accentBg}` : `0 0 0 1px ${tokens.borderColor}`,
                    }}
                  >
                    <AppearancePreview appearance={value} />
                  </div>
                  <div style={{ display: 'flex', minWidth: 0, alignItems: 'center', gap: 6 }}>
                    <span
                      style={{
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        fontSize: 13,
                        fontWeight: on ? 500 : 400,
                        color: on ? tokens.color : tokens.colorMuted,
                      }}
                    >
                      {label}
                    </span>
                    {on ? (
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke={tokens.accentBg}
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        style={{ marginLeft: 'auto', flexShrink: 0 }}
                      >
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                    ) : null}
                  </div>
                </button>
              )
            })}
          </div>
        </Section>
      </div>

      <div {...settingMark('theme-css')} onClick={links.css} style={{ cursor: 'pointer' }}>
        <Section>
          <SettingsRow
            label="Custom CSS"
            description={lines ? plural(lines, 'line', 'lines') : 'None'}
            control={
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={tokens.colorMuted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m9 18 6-6-6-6" />
              </svg>
            }
          />
        </Section>
      </div>

      {customised(current) ? (
        <div {...settingMark('theme-reset')}>
          <Section>
            <SettingsRow
              label="Reset theme"
              control={
                <Button size="sm" variant="default" onClick={() => void model.reset()}>
                  Reset
                </Button>
              }
            />
          </Section>
        </div>
      ) : null}
    </div>
  )
}

export const themePage = (model: ThemeModel, links: PageLinks) => <ThemePageView model={model} links={links} />
