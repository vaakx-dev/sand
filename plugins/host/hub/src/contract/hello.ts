export type HelloTags = Record<string, string>

const hashHelloValue = (value: unknown): string => Bun.hash(JSON.stringify(value)).toString(36)

const hashHelloTags = (tags: HelloTags): string => {
  const ordered = Object.keys(tags)
    .sort()
    .map(key => `${key}:${tags[key]}`)
    .join('\n')
  return Bun.hash(ordered).toString(36)
}

export { hashHelloTags, hashHelloValue }
