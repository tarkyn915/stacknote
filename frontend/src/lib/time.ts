const pad = (n: number) => String(n).padStart(2, '0')
const weekdays = ['日', '一', '二', '三', '四', '五', '六']

export const parseTime = (s: string) =>
  new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? `${s.slice(0, 19).replace(' ', 'T')}Z` : s)

const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

export const formatDay = (d: Date, now = new Date()) =>
  d.toDateString() === now.toDateString() ? '今天' : `${pad(d.getMonth() + 1)}-${pad(d.getDate())}(${weekdays[d.getDay()]})`

export const formatStackDay = (d: Date, now = new Date()) => {
  const date = `${d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}.`}${pad(d.getMonth() + 1)}.${pad(d.getDate())}`
  return `${d.toDateString() === now.toDateString() ? '今天' : `礼拜${weekdays[d.getDay()]}`} (${date})`
}

export const formatTime = (iso: string, now = new Date()) => {
  const d = parseTime(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${formatDay(d, now)} ${hm(d)}`
}

export const toLocalInput = (iso: string) => {
  const d = parseTime(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${hm(d)}`
}

export const fullTime = (iso: string) => {
  const d = parseTime(iso)
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} 周${weekdays[d.getDay()]} ${hm(d)}`
}

export const formatRange = (start: string | null, end: string | null, now = new Date()) => {
  if (!start && !end) return ''
  if (!end) return `${formatTime(start!, now)} 开始`
  if (!start) return `${formatTime(end, now)} 前`
  const sameDay = parseTime(start).toDateString() === parseTime(end).toDateString()
  return `${formatTime(start, now)} → ${sameDay ? hm(parseTime(end)) : formatTime(end, now)}`
}

export const humanize = (ms: number) => {
  const m = Math.round(ms / 60000)
  if (m < 60) return `${m}分钟`
  const h = Math.floor(m / 60)
  const mm = m % 60
  if (h < 24) return mm ? `${h}小时${mm}分钟` : `${h}小时`
  const d = Math.floor(h / 24)
  const hh = h % 24
  return hh ? `${d}天${hh}小时` : `${d}天`
}

export const formatSpan = (created: string, completed: string, now = new Date()) => {
  const c = parseTime(created)
  const d = parseTime(completed)
  const sameDay = c.toDateString() === d.toDateString()
  const identical = sameDay && hm(c) === hm(d)
  return {
    start: formatTime(created, now),
    end: identical ? '' : sameDay ? hm(d) : formatTime(completed, now),
    title: `创建 ${fullTime(created)}\n完成 ${fullTime(completed)}\n耗时 ${humanize(d.getTime() - c.getTime())}`,
  }
}
