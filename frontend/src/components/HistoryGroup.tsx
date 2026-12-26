import { Check, ChevronDown, Trash2 } from 'lucide-react'
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Note } from '../types'

interface Props {
  label: string
  date: Date
  notes: Note[]
  open: boolean
  onToggle: () => void
  onDeleteDay?: () => Promise<void> | void
  renderNote: (note: Note) => ReactNode
}

const STACK_HUES = [155, 207, 252, 30, 190, 345]

export function HistoryGroup({ label, date, notes, open, onToggle, onDeleteDay, renderNote }: Props) {
  const id = useId()
  const stackRef = useRef<HTMLDivElement>(null)
  const [transition, setTransition] = useState({ open, present: open, settled: open })
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000)

  if (transition.open !== open) {
    setTransition({ open, present: open || transition.present, settled: false })
  }

  useEffect(() => {
    const timer = setTimeout(() => setTransition({ open, present: open, settled: open }), 320)
    return () => clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!confirming) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) setConfirming(false)
    }
    const onPointerDown = (e: PointerEvent) => {
      if (!deleting && stackRef.current && !stackRef.current.contains(e.target as Node)) {
        setConfirming(false)
      }
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [confirming, deleting])

  const handleConfirmDelete = async () => {
    if (!onDeleteDay || deleting) return
    setDeleting(true)
    try {
      await onDeleteDay()
    } finally {
      setDeleting(false)
      setConfirming(false)
    }
  }

  return (
    <section className="history-group" data-open={open} style={{ '--stack-hue': STACK_HUES[day % STACK_HUES.length] } as CSSProperties}>
      <div
        ref={stackRef}
        className="history-stack"
        data-layers={notes.length >= 2 ? 2 : 0}
        data-confirming={confirming || undefined}
      >
        <div className="history-stack-face">
          {confirming ? (
            <div className="submenu-in flex w-full items-center gap-2 px-4 py-3 text-xs">
              <span className="min-w-0 flex-1 truncate text-white/90">
                删除 <span className="font-medium">{label}</span> 的 <span className="tabular-nums font-medium">{notes.length}</span> 项？
              </span>
              <button
                type="button"
                disabled={deleting}
                className="btn-press shrink-0 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] text-white/80 hover:bg-white/20 hover:text-white disabled:opacity-40"
                onClick={() => setConfirming(false)}
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleting}
                className="btn-press shrink-0 rounded-lg bg-red-500 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-red-400 disabled:opacity-50"
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? '删除中…' : '确认删除'}
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="history-stack-toggle"
                aria-expanded={open}
                aria-controls={id}
                aria-label={`${open ? '收起' : '展开'}${label}的 ${notes.length} 项已完成任务`}
                onClick={onToggle}
              >
                <span className="history-stack-date">{label}</span>
                <span className="history-stack-status">
                  <span>已完成 · <span className="tabular-nums">{notes.length}</span>项</span>
                  <Check size={12} strokeWidth={1.7} aria-hidden="true" />
                </span>
                <ChevronDown size={13} className="history-stack-chevron" aria-hidden="true" />
              </button>
              {onDeleteDay && (
                <button
                  type="button"
                  title={`删除 ${label} 的 ${notes.length} 项已完成`}
                  aria-label={`删除 ${label} 的 ${notes.length} 项已完成`}
                  className="history-stack-delete btn-press"
                  onClick={() => setConfirming(true)}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </>
          )}
        </div>
      </div>
      <div id={id} className="history-group-content" aria-hidden={!open} {...{ inert: open ? undefined : '' }}>
        <div className={`min-h-0 ${open && transition.settled ? 'overflow-visible' : 'overflow-hidden'}`}>
          <div className="history-task-list">
            {transition.present && notes.map(renderNote)}
          </div>
        </div>
      </div>
    </section>
  )
}
