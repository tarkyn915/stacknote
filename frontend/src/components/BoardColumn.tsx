import { Archive, Plus, X } from 'lucide-react'
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { COLUMN_MIME, COLORS, COLOR_LIST, type Column } from '../types'
import { startGhost } from '../lib/ghost'
import { useCanHover } from '../lib/useCanHover'

interface Props {
  column: Column
  count: number
  placeholder: boolean
  removable: boolean
  draggable?: boolean
  dragging?: boolean
  onDrop: (e: DragEvent<HTMLElement>) => void
  onHoverColumn: (after: boolean) => void
  onHoverGap: () => void
  onDragColumn: (id: string | null) => void
  onRename: (name: string) => void
  onColor: (color: Column['color']) => void
  onRemove: () => void
  onArchive: () => void
  onAdd: (text: string) => void
  done?: boolean
  hideHeader?: boolean
  children: ReactNode
}

export function BoardColumn({ column, count, placeholder, removable, draggable, dragging, done, hideHeader, onDrop, onHoverColumn, onHoverGap, onDragColumn, onRename, onColor, onRemove, onArchive, onAdd, children }: Props) {
  const canHover = useCanHover()
  const ref = useRef<HTMLElement>(null)
  const [over, setOver] = useState(false)
  const [editing, setEditing] = useState(false)
  const [palette, setPalette] = useState(false)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState(column.name)
  const [text, setText] = useState('')

  const submit = () => {
    setEditing(false)
    if (draft.trim() && draft.trim() !== column.name) onRename(draft.trim())
  }

  return (
    <section
      ref={ref}
      className={`board-column flex ${hideHeader ? 'h-auto' : 'h-full min-h-0'} min-w-[220px] flex-1 flex-col rounded-xl p-2.5 transition-[opacity,background-color] duration-200 ${over ? 'bg-amber-400/10' : 'bg-white/60'} ${
        dragging ? 'opacity-40' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault()
        if (e.dataTransfer.types.includes(COLUMN_MIME)) {
          const rect = e.currentTarget.getBoundingClientRect()
          onHoverColumn(e.clientX > rect.left + rect.width / 2)
        } else {
          setOver(true)
          onHoverGap()
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        onDrop(e)
      }}
    >
      {!hideHeader && (
        <header
            draggable={draggable && !editing}
            title={draggable ? '拖动调整列顺序' : undefined}
            className={`group relative flex items-center gap-2 px-0.5 pb-2 pt-1 text-sm text-gray-500 ${draggable ? 'cursor-grab' : ''}`}
            onDragStart={(e) => {
              e.dataTransfer.setData(COLUMN_MIME, column.id)
              e.dataTransfer.effectAllowed = 'move'
              onDragColumn(column.id)
              startGhost(e, ref.current!, 3)
            }}
            onDragEnd={() => onDragColumn(null)}
            onMouseLeave={canHover ? () => setPalette(false) : undefined}
          >
            <button
              title="列颜色"
              className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-black/20 hover:ring-2 hover:ring-gray-500"
              style={{ backgroundColor: COLORS[column.color].hex }}
              onClick={() => setPalette((v) => !v)}
            />
            {palette && !canHover && <div className="fixed inset-0 z-[5]" onClick={() => setPalette(false)} />}
            {palette && (
              <div className="absolute left-0 top-7 z-20 flex gap-1.5 rounded-full bg-white p-1.5 shadow-lg ring-1 ring-black/5">
                {COLOR_LIST.map((c) => (
                  <button
                    key={c}
                    title={c}
                    className={`h-4 w-4 rounded-full ring-1 ring-black/10 hover:ring-2 hover:ring-gray-500 ${c === column.color ? 'ring-2 ring-gray-700' : ''}`}
                    style={{ backgroundColor: COLORS[c].hex }}
                    onClick={() => {
                      setPalette(false)
                      if (c !== column.color) onColor(c)
                    }}
                  />
                ))}
              </div>
            )}
            {editing ? (
              <input
                autoFocus
                value={draft}
                maxLength={20}
                className="min-w-0 flex-1 rounded border-none bg-white px-1 text-sm text-gray-700 outline-none ring-1 ring-amber-400"
                onChange={(e) => setDraft(e.target.value)}
                onBlur={submit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submit()
                  if (e.key === 'Escape') {
                    setDraft(column.name)
                    setEditing(false)
                  }
                }}
              />
            ) : (
              <span
                title="点击重命名"
                className="flex-1 cursor-text truncate"
                onClick={() => {
                  setDraft(column.name)
                  setEditing(true)
                }}
              >
                {column.name} <span className="text-xs text-gray-400">{count}</span>
              </span>
            )}
            {done ? (
              <button title="一键归档本列" className="col-btn hover:text-gray-700" onClick={onArchive}>
                <Archive size={14} />
              </button>
            ) : (
              <>
                <button title="一键归档此列" className={`col-btn hover:text-gray-700 ${canHover ? 'hidden group-hover:block' : ''}`} onClick={onArchive}>
                  <Archive size={14} />
                </button>
                <button title="在此列新建便签" className="col-btn hover:text-gray-700" onClick={() => setAdding(true)}>
                  <Plus size={14} />
                </button>
              </>
            )}
            {removable && (
              <button title="删除此列" className={`col-btn hover:text-red-500 ${canHover ? 'hidden group-hover:block' : ''}`} onClick={onRemove}>
                <X size={14} />
              </button>
            )}
          </header>
          )}
      <div className={`flex min-h-24 flex-1 flex-col gap-3 px-0.5 pb-0.5 ${hideHeader ? 'overflow-visible' : 'board-scroll min-h-0 overflow-y-auto'}`}>
        {adding && (
          <form
            className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm shadow-sm ring-1 ring-amber-400"
            onSubmit={(e) => {
              e.preventDefault()
              if (text.trim()) onAdd(text.trim())
              setAdding(false)
              setText('')
            }}
          >
            <input
              autoFocus
              value={text}
              placeholder="写点什么… 回车创建"
              className="w-full bg-transparent text-gray-700 outline-none placeholder:text-gray-400"
              onChange={(e) => setText(e.target.value)}
              onBlur={() => setAdding(false)}
              onKeyDown={(e) => e.key === 'Escape' && setAdding(false)}
            />
          </form>
        )}
        {placeholder && !adding ? (
          <button
            className="flex min-h-24 w-full cursor-pointer items-center justify-center rounded-lg border-2 border-dashed border-gray-300 text-xs text-gray-400 transition-colors hover:border-amber-400 hover:bg-amber-400/5 hover:text-gray-600"
            onClick={() => setAdding(true)}
          >
            {canHover ? '拖拽至此，或点击直接新建' : '点击直接新建便签'}
          </button>
        ) : (
          children
        )}
      </div>
    </section>
  )
}
