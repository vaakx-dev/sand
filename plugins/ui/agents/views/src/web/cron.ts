import { parseCron } from '@sand/agent-schedule/contract'

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function cronText(value: string) {
  const cron = parseCron(value)
  const { minutes, hours, days, months } = cron
  const daysOfWeek = [...cron.weekdays].sort().join('')
  const daily = cron.weekdays.size === 7
  const matchingDays = () => {
    if (!cron.anyDay && !cron.anyWeekday) return undefined
    if (months.size !== 12) return undefined
    if (!cron.anyDay) return 'Monthly on day ' + [...days].join(', ')
    if (daily) return 'Daily'
    if (daysOfWeek === '12345') return 'Weekdays'
    if (daysOfWeek === '06') return 'Weekends'
    return [...cron.weekdays].map(day => weekdays[day]).join(', ')
  }
  const frequency = matchingDays()
  if (!frequency) return value
  if (frequency === 'Daily' && hours.length === 24) {
    if (minutes.length === 60) return 'Every minute'
    if (minutes.length === 1) return minutes[0] === 0 ? 'Hourly' : 'Hourly at :' + String(minutes[0]).padStart(2, '0')
    const step = minutes[1]!
    if (minutes.every((minute, index) => minute === index * step) && minutes.length * step === 60) return 'Every ' + step + ' minutes'
  }
  if (minutes.length !== 1 || hours.length > 4) return value
  const times = hours.map(hour => (hour % 12 || 12) + ':' + String(minutes[0]).padStart(2, '0') + (hour < 12 ? ' AM' : ' PM'))
  return frequency + ' at ' + times.join(', ')
}
