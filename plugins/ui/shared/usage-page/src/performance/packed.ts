import type { Columns, PackedColumns, Report, WatchReply } from './contract'

const BITS = 10
const MASK = (1 << BITS) - 1

function packColumns({ end, cpu, mem }: Columns): PackedColumns {
  let bytes = ''
  let buffer = 0
  let bits = 0
  for (const sample of [...cpu, ...mem]) {
    buffer |= (sample + 1) << bits
    bits += BITS
    while (bits >= 8) {
      bytes += String.fromCharCode(buffer & 255)
      buffer >>>= 8
      bits -= 8
    }
  }
  if (bits) bytes += String.fromCharCode(buffer)
  return [end, btoa(bytes)]
}

function unpackColumns([end, samples]: PackedColumns): Columns {
  const values: number[] = []
  let buffer = 0
  let bits = 0
  for (const byte of atob(samples)) {
    buffer |= byte.charCodeAt(0) << bits
    bits += 8
    if (bits >= BITS) {
      values.push((buffer & MASK) - 1)
      buffer >>>= BITS
      bits -= BITS
    }
  }
  const half = values.length / 2
  return { end, cpu: values.slice(0, half), mem: values.slice(half) }
}

function pack(report: Report): WatchReply {
  if ('bars' in report) return report
  const { series } = report
  return { ...report, series: { '5m': packColumns(series['5m']), '15m': packColumns(series['15m']), '1h': packColumns(series['1h']) } }
}

function unpack(report: WatchReply): Report {
  if ('bars' in report) return report
  const { series } = report
  return { ...report, series: { '5m': unpackColumns(series['5m']), '15m': unpackColumns(series['15m']), '1h': unpackColumns(series['1h']) } }
}

export { pack, unpack }
