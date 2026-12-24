const SIGNED_MEDIA_ATTR = /^(\/media\/[a-f0-9]{64}\.\d+\.[A-Za-z0-9_-]+\/[A-Za-z0-9%._~-]+)(#.*)?$/
const HTML_SCAN = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>|<((?:video|audio|source)\b(?:"[^"]*"|'[^']*'|[^>"'])*)>/gi
const SRC_ATTR = /([\s/])(src\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi

interface SignedMediaAttr {
  path: string
  fragment: string
}

function parseSignedMediaAttr(value: string): SignedMediaAttr | undefined {
  const match = SIGNED_MEDIA_ATTR.exec(value.trim())
  if (!match) return undefined
  return { path: match[1]!, fragment: match[2] ?? '' }
}

function rewriteTagSrc(tagBody: string, map: (path: string) => string): string {
  return tagBody.replace(SRC_ATTR, (full, lead: string, prefix: string, doubleQuoted?: string, singleQuoted?: string, unquoted?: string) => {
    const value = doubleQuoted ?? singleQuoted ?? unquoted ?? ''
    const parsed = parseSignedMediaAttr(value)
    if (!parsed) return full
    const next = `${map(parsed.path)}${parsed.fragment}`
    if (doubleQuoted !== undefined) return `${lead}${prefix}"${next}"`
    if (singleQuoted !== undefined) return `${lead}${prefix}'${next}'`
    return `${lead}${prefix}${next}`
  })
}

function rewriteWebMediaUrls(html: string, map: (path: string) => string): string {
  if (!html.includes('/media/')) return html
  return html.replace(HTML_SCAN, (match, tagBody?: string) => {
    if (!tagBody) return match
    return `<${rewriteTagSrc(tagBody, map)}>`
  })
}

export { parseSignedMediaAttr, rewriteWebMediaUrls, type SignedMediaAttr }
