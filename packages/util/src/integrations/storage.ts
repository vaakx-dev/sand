export const readStored = (key: string, maxChars = Infinity): unknown => {
  try {
    const raw = localStorage.getItem(key)
    return raw === null || raw.length > maxChars ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

export const writeStored = (key: string, value: unknown, maxChars = Infinity) => {
  try {
    const raw = JSON.stringify(value)
    if (raw.length > maxChars) return false
    localStorage.setItem(key, raw)
    return true
  } catch {
    return false
  }
}
