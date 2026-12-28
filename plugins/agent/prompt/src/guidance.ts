const MAX_FINDINGS = 4

function directive(text: string) {
  const prefix = /^(always|never|do not|don't|don’t) +/i.exec(text)
  const body = text.slice(prefix?.[0].length ?? 0)
  const key = body.replace(/^[A-Z](?=[a-z])/, letter => letter.toLowerCase())
  return { key, negative: !!prefix && prefix[1]!.toLowerCase() !== 'always' }
}

class Guidance {
  private exact = new Map<string, string>()
  private positive = new Map<string, string>()
  private negative = new Map<string, string>()
  private conflicts: string[] = []
  private repeats: string[] = []

  rule(text: string, source: string): void {
    if (!text || text.includes('\n') || this.conflicts.length >= MAX_FINDINGS) return
    const prior = this.exact.get(text)
    if (prior) {
      if (this.repeats.length < MAX_FINDINGS) this.repeats.push(`Repeated rule: ${prior} and ${source}`)
      return
    }
    this.exact.set(text, source)
    const { key, negative } = directive(text)
    const same = negative ? this.negative : this.positive
    const opposite = negative ? this.positive : this.negative
    if (same.has(key)) return
    same.set(key, source)
    const rival = opposite.get(key)
    if (rival) this.conflicts.push(`Possible conflict: ${rival} and ${source}`)
  }

  file(source: string, text: string): void {
    let fence: string | undefined
    const lines = text.split(/\r?\n/)
    for (const [index, line] of lines.entries()) {
      if (fence) {
        if (line.trim().startsWith(fence)) fence = undefined
        continue
      }
      fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
      if (fence) continue
      if (!/^[\p{L}\d*+-]/u.test(line) || /^[-*+]+$/.test(line)) continue
      const item = /^(?:[-*+] |\d+\. )(.+)$/.exec(line)?.[1]
      const next = lines[index + 1]
      if (item && next?.trim() && !/^(?:[-*+] |\d+\. |#)/.test(next)) continue
      if (!item && (lines[index - 1]?.trim() || next?.trim())) continue
      this.rule((item ?? line).trim(), `${source}:${index + 1}`)
    }
  }

  findings(): string[] {
    return [...this.conflicts, ...this.repeats].slice(0, MAX_FINDINGS)
  }

  summary(): string {
    const findings = this.findings()
    if (!findings.length) return ''
    return ['# Guidance review', ...findings, 'Check scope before acting. Preserve local exceptions. These matches do not authorize edits.'].join('\n')
  }
}

export { Guidance }
