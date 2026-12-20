function log(event: string, fields: Record<string, unknown>) {
  console.error(JSON.stringify({ time: new Date().toISOString(), event: 'voice.' + event, ...fields }))
}

export { log }
