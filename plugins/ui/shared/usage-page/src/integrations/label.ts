export function menuLabel(text: string, fill = false) {
  const label = document.createElement('span')
  label.textContent = text
  label.className = 'truncate'
  if (fill) label.style.flex = '1'
  return label
}
