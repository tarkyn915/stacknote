import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react'
import type { Note } from '../types'

interface Props {
  label: string
  date: Date
  notes: Note[]
  open: boolean
  onToggle: () => void
  renderNote: (note: Note) => ReactNode
}

const STACK_HUES = [155, 207, 252, 30, 190, 345]

export function HistoryGroup({ label, date, notes, open, onToggle, renderNote }: Props) {
  const id = useId()
  const [transition, setTransition] = useState({ open, present: open, settled: open })
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000)

  if (transition.open !== open) {
    setTransition({ open, present: open || transition.present, settled: false })
  }

  useEffect(() => {
    const timer = setTimeout(() => setTransition({ open, present: open, settled: open }), 320)
    return () => clearTimeout(timer)
  }, [open])

  return (
    <section className="history-group" data-open={open} style={{ '--stack-hue': STACK_HUES[day % STACK_HUES.length] } as CSSProperties}>
      <button
        type="button"
        className="history-stack"
        data-layers={notes.length >= 2 ? 2 : 0}
        aria-expanded={open}
        aria-controls={id}
        aria-label={`${open ? '收起' : '展开'}${label}的 ${notes.length} 项已完成任务`}
        onClick={onToggle}
      >
        <span className="history-stack-face">
          <span className="history-stack-date">{label}</span>
          <span className="history-stack-status">
            <span>已完成 · <span className="tabular-nums">{notes.length}</span>项</span>
            <Check size={12} strokeWidth={1.7} aria-hidden="true" />
          </span>
          <ChevronDown size={13} className="history-stack-chevron" aria-hidden="true" />
        </span>
      </button>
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
