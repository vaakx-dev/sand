const host = '127.0.0.1'
process.on('SIGTERM', () => {})
setTimeout(() => process.exit(1), 12_000)

if (process.argv[2] === 'worker') {
  const server = Bun.serve({ hostname: host, port: 0, fetch: () => new Response('alive') })
  console.error('Worker ready')
  await Bun.write('worker.json', JSON.stringify(server.url.href))
} else {
  const ready = process.argv[process.argv.indexOf('--ready-file') + 1]!
  await Bun.write(ready, '{')
  Bun.spawn([process.execPath, import.meta.path, 'worker'], { stderr: 'inherit' })
  const server = Bun.serve({
    hostname: host, port: 0,
    fetch: (request, server) => server.upgrade(request) ? undefined : new Response('Bad request', { status: 400 }),
    websocket: {
      async message(socket, data) {
        const { id, method } = JSON.parse(String(data))
        if (method === 'Browser.close') {
          socket.send(JSON.stringify({ method: 'closing' }))
          return
        }
        socket.send(JSON.stringify({ id, result: await Bun.file('worker.json').json() }))
      },
    },
  })
  while (!(await Bun.file('worker.json').exists())) await Bun.sleep(15)
  await Bun.write(ready, JSON.stringify({ host, port: server.port, websocket_path: '/devtools/browser' }))
}
