import { RotateCcw, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { formatTime } from '../lib/time'
import type { Column, Note } from '../types'
import { Modal } from './Modal'

export function ArchiveModal({ columns, onClose, onRestore }: { columns: Column[]; onClose: () => void; onRestore: (id: number) => void }) {
  const [notes, setNotes] = useState<Note[]>([])
  const [query, setQuery] = useState('')

  useEffect(() => {
    let live = true
    api.list(true).then((list) => live && setNotes(list), () => {})
    return () => {
      live = false
    }
  }, [])

  const visible = notes.filter((n) => n.content.toLowerCase().includes(query.toLowerCase()))
  const colName = (id: string) => columns.find((c) => c.id === id)?.name ?? '已删除的列'

  return (
    <Modal title={`归档记录 · ${notes.length}`} onClose={onClose}>
      <div className="border-b border-gray-100 px-4 py-2">
        <label className="flex items-center gap-2 text-sm text-gray-400">
          <Search size={14} />
          <input
            autoFocus
            value={query}
            placeholder="搜索归档便签"
            className="w-full bg-transparent text-gray-700 outline-none"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      <div className="flex-1 overflow-y-auto p-2">
        {visible.length === 0 && <p className="py-10 text-center text-sm text-gray-400">{notes.length ? '没有匹配的便签' : '还没有归档'}</p>}
        {visible.map((n) => (
          <div key={n.id} className="flex items-start gap-3 rounded-lg px-2 py-2 hover:bg-gray-50">
            <div className="min-w-0 flex-1">
              <p className="whitespace-pre-wrap text-sm text-gray-700 line-clamp-3">{n.content || '（空）'}</p>
              <p className="mt-1 text-[10px] text-gray-400">
                {colName(n.status)} · {formatTime(n.created_at)}
              </p>
            </div>
            <button
              title="恢复到看板"
              className="mt-0.5 flex shrink-0 items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-[11px] text-gray-600 hover:bg-amber-100 hover:text-amber-800"
              onClick={() => {
                setNotes((ns) => ns.filter((x) => x.id !== n.id))
                onRestore(n.id)
              }}
            >
              <RotateCcw size={12} />
              恢复
            </button>
          </div>
        ))}
      </div>
    </Modal>
  )
}
