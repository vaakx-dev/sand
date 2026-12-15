import type { PickSource } from '../contract'

export function filePickers(add: (files: Iterable<File>) => void) {
  const mounted = new Map<PickSource, Set<HTMLInputElement>>()
  function picker(source: PickSource, accept?: string, camera = false) {
    const inputs = new Set<HTMLInputElement>()
    mounted.set(source, inputs)
    return (
      <input
        type="file"
        hidden
        multiple={!camera}
        accept={accept}
        capture={camera ? 'environment' : undefined}
        ref={input => {
          if (!input) return
          inputs.add(input)
          return () => {
            inputs.delete(input)
          }
        }}
        onChange={({ currentTarget }) => {
          add(currentTarget.files ?? [])
          currentTarget.value = ''
        }}
      />
    )
  }
  const view = (
    <>
      {picker('files')}
      {picker('camera', 'image/*', true)}
      {picker('video', 'video/*', true)}
      {picker('library', 'image/*,video/*')}
    </>
  )
  return { view, pick: (source: PickSource = 'files') => [...(mounted.get(source) ?? [])].at(-1)?.click() }
}
