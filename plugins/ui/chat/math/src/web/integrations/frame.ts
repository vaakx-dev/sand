export const frame = (displayMode: boolean) => {
  const node = document.createElement('span')
  if (displayMode) node.className = 'mb-3 block overflow-x-auto overflow-y-hidden p-1 last:mb-0'
  return node
}
