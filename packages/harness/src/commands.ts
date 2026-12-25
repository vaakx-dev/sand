const serverCommand = `bun -e "console.log('booting'); const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() }); console.log('Server ready on :' + server.port)"`

const source = `
const { existsSync, watch } = require('node:fs')
const path = process.argv[1]
const watcher = watch(require('node:path').dirname(path), check)
function check() {
  if (existsSync(path)) watcher.close()
}
check()
`

function watchFileCommand(path: string) {
  return `"${process.execPath.replaceAll('\\', '/')}" -e "${source}" "${path.replaceAll('\\', '/')}"`
}

export { serverCommand, watchFileCommand }
