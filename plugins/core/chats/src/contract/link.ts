const threadScheme = 'thread'

const threadLinkNote = (thread: string, title: string) => `[${title}](${threadScheme}:${thread})`

export { threadLinkNote, threadScheme }
