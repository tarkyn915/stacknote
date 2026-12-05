import { Check, ExternalLink, Minus, Pin, Plus, Settings, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api, setKey } from '../lib/api'
import { parseTime } from '../lib/time'
import { COLORS, type Column, type Note, type Tag } from '../types'

interface Config {
  cols: string[]
  tags: string[]
}

declare global {
  interface Window {
    widget?: { openBoard: () => void; togglePin: () => void; close: () => void }
  }
}

const desktop = !!window.widget

const KEY = 'widgetConfig'
const WEEK = ['日', '一', '二', '三', '四', '五', '六']
const pad = (n: number) => String(n).padStart(2, '0')
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const readConfig = (): Config => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Config> | null
    return { cols: Array.isArray(saved?.cols) ? saved.cols : [], tags: Array.isArray(saved?.tags) ? saved.tags : [] }
  } catch {
    return { cols: [], tags: [] }
  }
}
const dayLabel = (key: string, now: Date) => {
  const d = new Date(key)
  const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000)
  const date = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return diff === 0 ? `今天 ${date}` : diff === 1 ? `明天 ${date}` : `${date} 周${WEEK[d.getDay()]}`
}

export function Widget() {
  const [notes, setNotes] = useState<Note[]>([])
  const [columns, setColumns] = useState<Column[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [config, setConfig] = useState<Config>(readConfig)
  const [now, setNow] = useState(() => new Date())
  const [settings, setSettings] = useState(false)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    let live = true
    const key = new URLSearchParams(location.search).get('key')
    if (key) {
      setKey(key)
      history.replaceState(null, '', '/widget')
    }
    const load = () =>
      Promise.all([api.list(), api.columns(), api.tags()]).then(([n, c, t]) => {
        if (!live) return
        setNotes(n)
        setColumns(c)
        setTags(t)
      }, () => {})
    void load()
    const id = setInterval(load, 30000)
    window.addEventListener('focus', load)
    return () => {
      live = false
      clearInterval(id)
      window.removeEventListener('focus', load)
    }
  }, [])

  useEffect(() => localStorage.setItem(KEY, JSON.stringify(config)), [config])
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(id)
  }, [])

  const colIds = useMemo(() => config.cols.length ? config.cols : columns.filter((c) => c.color !== 'green').map((c) => c.id), [config.cols, columns])
  const visible = useMemo(
    () => notes.filter((n) => colIds.includes(n.status) && (!config.tags.length || config.tags.includes(n.tag ?? ''))),
    [notes, colIds, config.tags],
  )

  const groups = useMemo(() => {
    const map = new Map<string, Note[]>()
    for (const n of visible) {
      const iso = n.start_at ?? n.scheduled_at
      const key = iso ? parseTime(iso).toDateString() : ''
      map.set(key, [...(map.get(key) ?? []), n])
    }
    return [...map.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : new Date(a).getTime() - new Date(b).getTime()))
  }, [visible])

  const toggle = (note: Note, index: number) => {
    const lines = note.content.split('\n')
    lines[index] = lines[index].replace(/^(- )?\[([x ])\]/, (_, p, m) => `${p ?? ''}[${m === 'x' ? ' ' : 'x'}]`)
    const content = lines.join('\n')
    setNotes((ns) => ns.map((n) => (n.id === note.id ? { ...n, content } : n)))
    api.update(note.id, { content }).catch(() => {})
  }

  const add = () => {
    const content = draft.trim()
    if (!content) return
    setDraft('')
    setAdding(false)
    api.create({ content, status: colIds[0] }).then((n) => setNotes((ns) => [n, ...ns]), () => {})
  }

  const toggleIn = (key: 'cols' | 'tags', id: string) =>
    setConfig((c) => ({ ...c, [key]: c[key].includes(id) ? c[key].filter((x) => x !== id) : [...c[key], id] }))

  return (
    <div className={`${desktop ? 'h-screen overflow-hidden bg-transparent' : 'min-h-screen'} text-gray-100`}>
      <div className={`mx-auto flex ${desktop ? 'h-full' : 'min-h-screen'} max-w-md flex-col gap-3 p-4 ${desktop ? 'rounded-2xl bg-[#1f1f1f]/90 shadow-2xl ring-1 ring-white/10' : ''}`}>
        <header className="flex items-center justify-between" style={{ ['WebkitAppRegion' as string]: desktop ? 'drag' : undefined }}>
          <h1 className="text-sm font-medium tracking-widest text-gray-400">待办</h1>
          <div className="flex items-center gap-1" style={{ ['WebkitAppRegion' as string]: desktop ? 'no-drag' : undefined }}>
            {desktop && (
              <>
                <button title="取消 / 恢复置顶" className="p-1.5 text-gray-400 hover:text-white" onClick={() => window.widget!.togglePin()}>
                  <Pin size={14} />
                </button>
                <button title="打开看板" className="p-1.5 text-gray-400 hover:text-white" onClick={() => window.widget!.openBoard()}>
                  <ExternalLink size={14} />
                </button>
                <button title="最小化（Alt+Shift+W 召回）" className="p-1.5 text-gray-400 hover:text-white" onClick={() => window.widget!.close()}>
                  <Minus size={16} />
                </button>
              </>
            )}
            <button title="小组件设置" className={`p-1.5 ${settings ? 'text-amber-400' : 'text-gray-400'} hover:text-white`} onClick={() => setSettings((v) => !v)}>
              <Settings size={16} />
            </button>
            <button title="快速添加" className="p-1.5 text-gray-400 hover:text-white" onClick={() => setAdding(true)}>
              <Plus size={16} />
            </button>
          </div>
        </header>

        {settings && (
          <div className="flex flex-col gap-3 rounded-xl bg-white/5 p-3 text-xs">
            <div>
              <p className="mb-1 text-gray-500">显示的列（不选 = 除绿色外的全部）</p>
              <div className="flex flex-wrap gap-1.5">
                {columns.map((c) => (
                  <button
                    key={c.id}
                    className={`rounded-full px-2.5 py-1 ring-1 ${config.cols.includes(c.id) ? 'bg-amber-400 text-gray-900 ring-amber-400' : 'ring-white/20 text-gray-300'}`}
                    onClick={() => toggleIn('cols', c.id)}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1 text-gray-500">只看标签（不选 = 全部）</p>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <button
                    key={t.id}
                    className={`flex items-center gap-1 rounded-full px-2.5 py-1 ring-1 ${config.tags.includes(t.id) ? 'ring-white' : 'ring-white/20 text-gray-300'}`}
                    onClick={() => toggleIn('tags', t.id)}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: COLORS[t.color].hex }} />
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {adding && (
          <div className="flex items-center gap-2 rounded-xl bg-white/5 p-2">
            <input
              autoFocus
              value={draft}
              placeholder={`添加到「${columns.find((c) => c.id === colIds[0])?.name ?? ''}」，回车保存`}
              className="w-full bg-transparent text-sm outline-none placeholder:text-gray-500"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add()
                if (e.key === 'Escape') setAdding(false)
              }}
            />
            <button className="text-gray-500 hover:text-white" onClick={() => setAdding(false)}>
              <X size={14} />
            </button>
          </div>
        )}

        {groups.length === 0 && <p className="py-16 text-center text-sm text-gray-500">没有待办</p>}

        <div className={`flex flex-col gap-3 ${desktop ? 'min-h-0 flex-1 overflow-y-auto' : ''}`}>
        {groups.map(([key, list]) => (
          <section key={key || 'none'}>
            <h2 className="mb-1 px-1 text-xs font-medium text-gray-400">{key ? dayLabel(key, now) : '未安排'}</h2>
            <ul className="flex flex-col gap-1.5">
              {list.map((n) => {
                const start = n.start_at ? parseTime(n.start_at) : null
                const end = n.scheduled_at ? parseTime(n.scheduled_at) : null
                return (
                  <li
                    key={n.id}
                    className="flex gap-3 rounded-xl px-3 py-2"
                    style={{ backgroundColor: 'rgba(255,255,255,0.06)', borderLeft: `3px solid ${tags.find((t) => t.id === n.tag) ? COLORS[tags.find((t) => t.id === n.tag)!.color].hex : '#EAB308'}` }}
                  >
                    <div className="w-11 shrink-0 pt-0.5 text-[11px] leading-4 text-gray-400">
                      {start ? hm(start) : '全天'}
                      {end && start && end.toDateString() === start.toDateString() && <div>{hm(end)}</div>}
                    </div>
                    <div className="min-w-0 flex-1 text-sm leading-6">
                      {n.content.split('\n').map((line, i) => {
                        const m = line.match(/^(- )?\[([x ])\] (.*)$/)
                        if (!m) return <div key={i} className={i ? 'text-gray-300' : ''}>{line}</div>
                        const done = m[2] === 'x'
                        return (
                          <div key={i} className="flex items-start gap-2">
                            <button
                              className={`mt-1.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border ${done ? 'border-amber-400 bg-amber-400 text-gray-900' : 'border-gray-400'}`}
                              onClick={() => toggle(n, i)}
                            >
                              {done && <Check size={10} strokeWidth={3} />}
                            </button>
                            <span className={done ? 'text-gray-500 line-through' : ''}>{m[3]}</span>
                          </div>
                        )
                      })}
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        </div>
      </div>
    </div>
  )
}
