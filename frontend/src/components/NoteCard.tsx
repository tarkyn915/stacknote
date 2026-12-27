import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  Copy,
  CornerUpRight,
  Flag,
  Folder,
  GripVertical,
  MoreHorizontal,
  Palette,
  Pencil,
  Pin,
  Play,
  Tag as TagIcon,
  Trash2,
} from 'lucide-react'
import { createPortal, flushSync } from 'react-dom'
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { convertTaskAtCaret, placeCaretAtEnd, toHtml, toText } from '../lib/editor'
import { startGhost } from '../lib/ghost'
import { startTouchDrag } from '../lib/touchDrag'
import { useCanHover } from '../lib/useCanHover'
import { formatRange, formatSpan, formatTime, fullTime, parseTime } from '../lib/time'
import { copyText, toast, uploadImage } from '../lib/toast'
import { COLORS, COLOR_LIST, PRIORITIES, type Column, type Note, type NoteGroup, type NotePatch, type SaveState, type Tag } from '../types'
import { PriorityPopover } from './PriorityPicker'
import { SchedulePopover } from './SchedulePicker'

interface Props {
  note: Note
  columns: Column[]
  tags: Tag[]
  groups?: NoteGroup[]
  saveState?: SaveState
  autoFocus?: boolean
  boardDrag?: boolean
  touchDrag?: boolean
  muted?: boolean
  done?: boolean
  onToggleDone: (id: number) => void
  onDelete: (id: number) => void
  onManageTags: () => void
  onPatch: (id: number, patch: NotePatch) => void
  onContent: (id: number, content: string) => void
  onMove?: (id: number, to: string, groupId: string | null, target?: number, before?: boolean) => void
  allNotes?: Note[]
  onDragNote: (id: number | null) => void
}

type Menu = null | 'main' | 'tag' | 'move' | 'color'
type MoveTarget = { column: Column; group: NoteGroup | null }

const STATUS_TEXT: Record<SaveState, string> = {
  dirty: '',
  saving: '保存中…',
  saved: '已保存',
  error: '保存失败',
}

const FOLD_LINES = 5

const Item = ({ icon, children, onClick, danger, active }: { icon: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean; active?: boolean }) => (
  <button
    className={`note-menu-item flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-gray-100 ${danger ? 'text-red-500' : ''} ${active ? 'font-medium' : ''}`}
    onClick={onClick}
  >
    <span className={danger ? 'text-red-500' : 'text-gray-400'}>{icon}</span>
    {children}
  </button>
)

const LONG_PRESS_MS = 260
const MOVE_TOLERANCE = 10

export function NoteCard({ note, columns, tags, groups = [], saveState, autoFocus, boardDrag, touchDrag, muted, done, onToggleDone, onDelete, onManageTags, onPatch, onContent, onMove, allNotes = [], onDragNote }: Props) {
  const canHover = useCanHover()
  const editorRef = useRef<HTMLDivElement>(null)
  const dragOk = useRef(false)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressPoint = useRef({ x: 0, y: 0 })
  const pressTarget = useRef<HTMLElement | null>(null)
  const [menu, setMenu] = useState<Menu>(null)
  const [scheduleAnchor, setScheduleAnchor] = useState<HTMLElement | null>(null)
  const [priorityAnchor, setPriorityAnchor] = useState<HTMLElement | null>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const timeBtnRef = useRef<HTMLButtonElement>(null)
  const priorityBadgeRef = useRef<HTMLButtonElement>(null)
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null)
  const [dragging, setDragging] = useState(false)
  const [focused, setFocused] = useState(false)
  const [editing, setEditing] = useState(!!autoFocus)
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const tag = tags.find((t) => t.id === note.tag)
  const noteGroup = note.group_id ? groups.find((g) => g.id === note.group_id && g.column_id === note.status) : undefined
  const priorityMeta = note.priority ? PRIORITIES[note.priority] : null
  const customTint = note.color !== 'auto' ? note.color : null
  const range = formatRange(note.start_at, note.scheduled_at)
  const expired = !!note.scheduled_at && parseTime(note.scheduled_at).getTime() < now
  const clamped = overflow && !expanded && !focused

  useEffect(() => {
    const el = editorRef.current!
    if (document.activeElement !== el && toText(el) !== note.content) el.innerHTML = toHtml(note.content)
  }, [note.content])

  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const cs = getComputedStyle(el)
        const line = parseFloat(cs.lineHeight)
        const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
        setOverflow(el.scrollHeight - pad > line * FOLD_LINES + 4)
      })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [note.content])

  useEffect(() => {
    if (!autoFocus) return
    let caretFrame = 0
    const frame = requestAnimationFrame(() => {
      setEditing(true)
      caretFrame = requestAnimationFrame(() => placeCaretAtEnd(editorRef.current!))
    })
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(caretFrame)
    }
  }, [autoFocus])

  useEffect(() => {
    if (!note.scheduled_at) return
    const id = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(id)
  }, [note.scheduled_at])

  useEffect(() => {
    if (!lightbox) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setLightbox(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox])

  const commit = () => {
    const text = toText(editorRef.current!)
    if (text !== note.content) onContent(note.id, text)
  }

  const handleInput = (e: FormEvent<HTMLDivElement>) => {
    const native = e.nativeEvent as InputEvent
    if (native.isComposing) return
    if (native.inputType === 'insertText' && native.data === ' ') convertTaskAtCaret(editorRef.current!)
    commit()
  }

  const handlePaste = async (e: ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault()
    const image = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'))
    if (!image) {
      document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
      return commit()
    }
    const editor = editorRef.current
    const selection = window.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
    try {
      const markdown = await uploadImage(image)
      editor?.focus()
      if (editor && range && editor.contains(range.commonAncestorContainer)) {
        selection?.removeAllRanges()
        selection?.addRange(range)
      }
      document.execCommand('insertText', false, markdown)
      commit()
    } catch {
      toast('图片上传失败')
    }
  }

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    const box = target.closest<HTMLElement>('.task')
    if (box) {
      box.dataset.task = box.dataset.task === 'x' ? '' : 'x'
      box.parentElement!.classList.toggle('done', box.dataset.task === 'x')
      return commit()
    }
    if (editing) return
    const link = target.closest<HTMLAnchorElement>('a.md-a')
    if (link) {
      e.preventDefault()
      return window.open(link.href, '_blank', 'noopener,noreferrer')
    }
    const code = target.closest<HTMLElement>('code.md-c')
    if (code) return void copyText(code.textContent ?? '')
    const img = target.closest<HTMLImageElement>('img.md-img')
    if (img) setLightbox(img.src)
  }

  const handleDragStart = (e: DragEvent<HTMLElement>) => {
    if (!dragOk.current) return e.preventDefault()
    e.dataTransfer.setData('text/plain', String(note.id))
    e.dataTransfer.effectAllowed = 'move'
    startGhost(e, e.currentTarget, 6)
    setDragging(true)
    onDragNote(note.id)
  }

  const startEdit = () => {
    setMenu(null)
    flushSync(() => setEditing(true))
    placeCaretAtEnd(editorRef.current!)
  }

  const clearPress = () => {
    if (pressTimer.current !== null) {
      clearTimeout(pressTimer.current)
      pressTimer.current = null
    }
    pressTarget.current = null
  }

  const beginLongPress = () => {
    pressTimer.current = null
    const el = pressTarget.current
    if (!el) return
    // Dragging across columns targets the tab strip, so bring it back on screen before the drag starts.
    if (window.scrollY > 0) {
      window.scrollTo(0, 0)
    }
    if (!startTouchDrag(el, { clientX: pressPoint.current.x, clientY: pressPoint.current.y } as PointerEvent, () => {
      setDragging(false)
      onDragNote(null)
    })) return
    setDragging(true)
    onDragNote(note.id)
  }

  const handlePointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (!touchDrag || e.pointerType === 'mouse' || e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.closest('button, input, select, a, .editor')) return
    clearPress()
    pressPoint.current = { x: e.clientX, y: e.clientY }
    // React clears e.currentTarget after dispatch, so the timer must read a saved reference.
    pressTarget.current = e.currentTarget
    pressTimer.current = setTimeout(beginLongPress, LONG_PRESS_MS)
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (pressTimer.current === null) return
    if (Math.hypot(e.clientX - pressPoint.current.x, e.clientY - pressPoint.current.y) > MOVE_TOLERANCE) clearPress()
  }

  const panel = (title: string, children: ReactNode) => (
    <div className="submenu-in">
      <button className="note-menu-item flex w-full items-center gap-1 px-2 py-1.5 text-left text-gray-400 hover:text-gray-700" onClick={() => setMenu('main')}>
        <ChevronLeft size={13} />
        {title}
      </button>
      <div className="border-t border-gray-100 pt-1">{children}</div>
    </div>
  )

  const choice = (label: string, selected: boolean, onClick: () => void, dot?: string) => (
    <button className={`note-menu-item flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-gray-100 ${selected ? 'font-medium' : ''}`} onClick={onClick}>
      {dot !== undefined && <span className="h-2.5 w-2.5 rounded-full ring-1 ring-black/10" style={{ backgroundColor: dot }} />}
      {label}
    </button>
  )

  const closeMenu = () => {
    setMenu(null)
    setMoveTarget(null)
  }

  const moveTo = (column: Column, group: NoteGroup | null, target?: number, before?: boolean) => {
    if (column.id === note.status && (group?.id ?? null) === (note.group_id ?? null) && target === undefined) return closeMenu()
    onMove?.(note.id, column.id, group?.id ?? null, target, before)
    closeMenu()
  }

  const notesIn = (target: MoveTarget) =>
    allNotes.filter(
      (n) => n.id !== note.id && n.status === target.column.id && (target.column.color === 'green' || (n.group_id ?? null) === (target.group?.id ?? null)),
    )

  const positionPicker = (target: MoveTarget) => {
    const candidates = notesIn(target)
    const anchor = candidates.find((n) => !n.is_pinned)
    return (
      <div className="move-position ml-4 border-l-2 border-gray-100 pl-2">
        <button className="note-menu-item flex w-full items-center gap-2 rounded px-2 py-2 text-left text-gray-500 hover:bg-gray-100" onClick={() => moveTo(target.column, target.group, anchor?.id, anchor ? true : undefined)}>
          <ArrowUpToLine size={14} />
          放到最前
        </button>
        {candidates.length > 0 && (
          <div className="move-panel max-h-[32dvh] overflow-y-auto">
            {candidates.map((candidate) => (
              <div key={candidate.id} className="flex items-center rounded hover:bg-gray-100">
                <span className="min-w-0 flex-1 truncate px-2 py-2 text-gray-600">{candidate.content || '（空白）'}</span>
                <button className="move-arrow" aria-label={`放到 ${candidate.content || '此便签'} 之前`} onClick={() => moveTo(target.column, target.group, candidate.id, true)}>
                  <ArrowUp size={15} />
                </button>
                <button className="move-arrow" aria-label={`放到 ${candidate.content || '此便签'} 之后`} onClick={() => moveTo(target.column, target.group, candidate.id, false)}>
                  <ArrowDown size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  const isExpanded = (column: Column, group: NoteGroup | null) =>
    moveTarget?.column.id === column.id && (moveTarget.group?.id ?? null) === (group?.id ?? null)

  return (
    <article
      draggable={boardDrag}
      data-priority={note.priority ?? undefined}
      data-tint={customTint ?? undefined}
      data-dragging={dragging || undefined}
      onDragStart={boardDrag ? handleDragStart : undefined}
      onDragEnd={() => {
        setDragging(false)
        onDragNote(null)
      }}
      className={`note ${note.is_pinned ? 'note-pinned' : ''} relative rounded-lg transition-[opacity,transform,box-shadow,background-color,border-color] duration-300 ${
        note.in_progress ? 'note-in-progress' : ''
      } ${dragging || menu ? 'z-30' : ''} ${dragging ? 'cursor-grabbing' : muted ? 'opacity-85 hover:opacity-100' : ''}`}
      onMouseLeave={canHover ? () => setMenu(null) : undefined}
      onPointerDown={touchDrag ? handlePointerDown : undefined}
      onPointerMove={touchDrag ? handlePointerMove : undefined}
      onPointerUp={touchDrag ? clearPress : undefined}
      onPointerCancel={touchDrag ? clearPress : undefined}
      onMouseDown={(e) => {
        dragOk.current = !(e.target as HTMLElement).closest('button, input, select, a') && (editing || !(e.target as HTMLElement).closest('.editor'))
      }}
    >
      {menu && <div className="fixed inset-0 z-[5]" onClick={closeMenu} />}
      {menu && !canHover && createPortal(<div className="modal-backdrop-in fixed inset-0 z-[60] bg-black/40 backdrop-blur-[2px]" onClick={closeMenu} />, document.body)}

      <button
        title={done ? '标记为未完成' : '标记为已完成'}
        data-done={done}
        className="done-check absolute left-2 top-[31px] z-10 flex h-4 w-4 items-center justify-center rounded-full border-[1.5px]"
        onClick={() => onToggleDone(note.id)}
      >
        {done && <Check size={11} strokeWidth={3} />}
      </button>

      <div data-handle title={boardDrag ? '拖动到其他列' : touchDrag ? '长按拖动' : undefined} className={`absolute inset-x-0 top-0 z-10 h-8 ${boardDrag && !dragging ? 'cursor-grab' : ''} touch-drag-handle`}>
        {touchDrag && <GripVertical size={14} className="grip-hint pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 opacity-35" />}
        <div className="pointer-events-none absolute left-8 top-2 flex items-center gap-1 text-[10px] leading-none">
          {priorityMeta && (
            <button
              ref={priorityBadgeRef}
              type="button"
              title={`事件等级：${priorityMeta.label} ${priorityMeta.name}（点击修改）`}
              className="priority-badge btn-press pointer-events-auto flex items-center rounded-full px-1.5 py-0.5 font-bold leading-none text-white shadow-sm ring-1 ring-white/25"
              style={{ backgroundColor: priorityMeta.bg }}
              onClick={(e) => {
                e.stopPropagation()
                setPriorityAnchor(priorityBadgeRef.current)
              }}
            >
              {priorityMeta.label}
            </button>
          )}
          {note.is_pinned && noteGroup && (
            <span className="note-tag-pill flex items-center gap-1 rounded-full px-1.5 py-0.5 opacity-85">
              <Folder size={9} />
              {noteGroup.name}
            </span>
          )}
          {note.in_progress && (
            <span className="flex items-center gap-1 rounded-full bg-sky-500 px-2 py-0.5 font-medium text-white">
              <span className="progress-dot h-1.5 w-1.5 rounded-full bg-white" />
              进行中
            </span>
          )}
          {tag && (
            <span className="note-tag-pill flex items-center gap-1 rounded-full px-2 py-0.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: COLORS[tag.color].hex }} />
              {tag.name}
            </span>
          )}
        </div>

        <div className="card-actions absolute right-1.5 top-1.5 flex items-center gap-0.5">
          <button className="tb-btn" title="复制全文" onClick={() => void copyText(note.content)}>
            <Copy size={15} />
          </button>
          <button
            className={`tb-btn ${note.is_pinned ? 'pinned' : ''}`}
            title={note.is_pinned ? '取消置顶' : '置顶'}
            onClick={() => onPatch(note.id, { is_pinned: !note.is_pinned })}
          >
            <Pin size={15} fill={note.is_pinned ? 'currentColor' : 'none'} className={note.is_pinned ? '' : '-rotate-45'} />
          </button>
          <button ref={moreBtnRef} className="tb-btn" title="更多" data-open={!!menu} onClick={() => setMenu((m) => (m ? null : 'main'))}>
            <MoreHorizontal size={16} />
          </button>

          {menu && (() => {
            const sheet = (
              <div
                className={
                canHover
                  ? 'menu-pop-in absolute right-0 top-full mt-1 z-30 w-44 rounded-xl bg-white p-1.5 text-xs text-gray-700 shadow-xl ring-1 ring-black/5'
                  : 'touch-sheet fixed inset-x-0 bottom-0 z-[70] rounded-t-2xl bg-white px-2 pb-[calc(env(safe-area-inset-bottom)+8px)] pt-1 text-sm text-gray-700 shadow-2xl'
                }
              >
                {!canHover && <div className="move-sheet-handle" />}
              {menu === 'main' && (
                <>
                  <Item icon={<Pencil size={13} />} onClick={startEdit}>
                    编辑
                  </Item>
                  <Item
                    icon={<Play size={13} />}
                    active={note.in_progress}
                    onClick={() => {
                      onPatch(note.id, { in_progress: !note.in_progress, is_pinned: !note.in_progress ? true : note.is_pinned })
                      closeMenu()
                    }}
                  >
                    {note.in_progress ? '取消进行中' : '标记进行中'}
                  </Item>
                  <Item icon={<TagIcon size={13} />} onClick={() => setMenu('tag')}>
                    标签
                  </Item>
                  <Item icon={<Clock size={13} />} onClick={() => (closeMenu(), setScheduleAnchor(moreBtnRef.current))}>
                    时间
                  </Item>
                  <Item
                    icon={<Flag size={13} style={priorityMeta ? { color: priorityMeta.color } : undefined} />}
                    active={!!priorityMeta}
                    onClick={() => (closeMenu(), setPriorityAnchor(moreBtnRef.current))}
                  >
                    {priorityMeta ? `等级 · ${priorityMeta.label}` : '事件等级'}
                  </Item>
                  <Item icon={<CornerUpRight size={13} />} onClick={() => setMenu('move')}>
                    移至…
                  </Item>
                  <Item icon={<Palette size={13} />} onClick={() => setMenu('color')}>
                    颜色
                  </Item>
                  <div className="my-1 border-t border-gray-100" />
                  <Item icon={<Trash2 size={13} />} danger onClick={() => onDelete(note.id)}>
                    删除
                  </Item>
                </>
              )}

              {menu === 'tag' &&
                panel('标签', (
                  <>
                    {[...tags, null].map((t) =>
                      choice(t?.name ?? '无标签', note.tag === (t?.id ?? null), () => (onPatch(note.id, { tag: t?.id ?? null }), closeMenu()), t ? COLORS[t.color].hex : undefined),
                    )}
                    <button className="w-full px-2 py-1.5 text-left text-gray-400 hover:text-gray-700" onClick={() => (closeMenu(), onManageTags())}>
                      管理标签…
                    </button>
                  </>
                ))}

              {menu === 'move' && (
                <div className="move-sheet submenu-in">
                  <div className="flex items-center justify-between px-2 pb-1 pt-2">
                    <span className="text-xs font-medium text-gray-400">移至</span>
                    <button className="note-menu-item flex items-center gap-1 rounded px-2 py-1 text-xs text-gray-400 hover:text-gray-700" onClick={closeMenu}>
                      取消
                    </button>
                  </div>
                  <div className="move-panel max-h-[56dvh] overflow-y-auto">
                    {columns.map((c) => (
                      <div key={c.id}>
                        <div className="flex items-center">
                          <button className="note-menu-item flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-2 text-left hover:bg-gray-100" onClick={() => moveTo(c, null)}>
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/10" style={{ backgroundColor: COLORS[c.color].hex }} />
                            <span className="truncate">{c.name}</span>
                            {c.id === note.status && !note.group_id && <Check size={13} className="ml-auto shrink-0 text-gray-400" />}
                          </button>
                          <button
                            className={`move-arrow ${isExpanded(c, null) ? 'rotate-180 text-gray-700' : ''}`}
                            aria-label={`选择在 ${c.name} 中的位置`}
                            aria-expanded={isExpanded(c, null)}
                            onClick={() => setMoveTarget(isExpanded(c, null) ? null : { column: c, group: null })}
                          >
                            <ChevronDown size={15} />
                          </button>
                        </div>
                        {isExpanded(c, null) && positionPicker({ column: c, group: null })}
                        {c.color !== 'green' &&
                          groups.filter((group) => group.column_id === c.id).map((group) => (
                            <div key={group.id}>
                              <div className="flex items-center pl-4">
                                <button className="note-menu-item flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-2 text-left hover:bg-gray-100" onClick={() => moveTo(c, group)}>
                                  <span className="truncate text-gray-600">{group.name}</span>
                                  {note.status === c.id && note.group_id === group.id && <Check size={13} className="ml-auto shrink-0 text-gray-400" />}
                                </button>
                                <button
                                  className={`move-arrow ${isExpanded(c, group) ? 'rotate-180 text-gray-700' : ''}`}
                                  aria-label={`选择在 ${group.name} 中的位置`}
                                  aria-expanded={isExpanded(c, group)}
                                  onClick={() => setMoveTarget(isExpanded(c, group) ? null : { column: c, group })}
                                >
                                  <ChevronDown size={15} />
                                </button>
                              </div>
                              {isExpanded(c, group) && positionPicker({ column: c, group })}
                            </div>
                          ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {menu === 'color' &&
                panel('颜色', (
                  <div className="flex flex-wrap gap-1.5 px-2 py-1.5">
                    <button
                      title="默认中性"
                      className={`h-5 w-5 rounded-full bg-gradient-to-br from-white via-zinc-300 to-zinc-700 ring-1 ring-black/15 ${note.color === 'auto' ? 'ring-2 ring-amber-400' : ''}`}
                      onClick={() => (onPatch(note.id, { color: 'auto' }), closeMenu())}
                    />
                    {COLOR_LIST.map((c) => (
                      <button
                        key={c}
                        className={`h-5 w-5 rounded-full ring-1 ring-black/10 ${c === note.color ? 'ring-2 ring-amber-400' : ''}`}
                        style={{ backgroundColor: COLORS[c].hex }}
                        onClick={() => (onPatch(note.id, { color: c }), closeMenu())}
                      />
                    ))}
                  </div>
                ))}
              </div>
            )
            return canHover ? sheet : createPortal(sheet, document.body)
          })()}
        </div>
      </div>

      <div
        ref={editorRef}
        className={`editor ${clamped ? 'clamped' : ''} ${done && !editing ? 'editor-done' : ''}`}
        contentEditable={editing}
        suppressContentEditableWarning
        spellCheck={false}
        title="双击编辑；Enter 换行，Ctrl+Enter 保存退出，Esc 退出"
        data-placeholder={note.content ? undefined : '写点什么…'}
        onInput={handleInput}
        onCompositionEnd={commit}
        onDoubleClick={(e) => {
          e.preventDefault()
          startEdit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
            e.preventDefault()
            editorRef.current!.blur()
          }
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false)
          commit()
          editorRef.current!.innerHTML = toHtml(toText(editorRef.current!))
          setEditing(false)
        }}
        onPaste={handlePaste}
        onClick={handleClick}
      />

      {overflow && (
        <button
          className="relative z-10 mx-auto -mt-3 mb-0.5 block rounded-full bg-black/10 px-2.5 py-0.5 text-[10px] leading-none hover:bg-black/20"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? '收起' : '展开'}
        </button>
      )}

      <div className={`flex items-center justify-end gap-2 whitespace-nowrap px-4 pb-2 text-[10px] leading-none ${boardDrag ? 'cursor-grab' : ''}`}>
        <span className={`mr-auto ${saveState === 'error' ? 'text-red-500' : 'opacity-50'}`}>{STATUS_TEXT[saveState ?? 'dirty']}</span>
        {range && (
          <button
            ref={timeBtnRef}
            type="button"
            title="点击修改时间"
            className={`cursor-pointer rounded px-1 py-0.5 transition-opacity hover:bg-black/10 hover:opacity-100 ${expired ? 'note-time-expired !opacity-100 font-medium' : 'opacity-65'}`}
            onClick={() => setScheduleAnchor(timeBtnRef.current)}
          >
            {range}
          </button>
        )}
        {done && note.completed_at ? (
          (() => {
            const s = formatSpan(note.created_at, note.completed_at!)
            return (
              <span className="text-xs" title={s.title}>
                <span className="opacity-40">{s.start}</span>
                {s.end && (
                  <>
                    <span className="opacity-40"> → </span>
                    <span className="opacity-80">{s.end}</span>
                  </>
                )}
              </span>
            )
          })()
        ) : (
          <span className="text-xs opacity-50" title={fullTime(note.created_at)}>
            {formatTime(note.created_at)}
          </span>
        )}
      </div>

      {scheduleAnchor && (
        <SchedulePopover
          anchorEl={scheduleAnchor}
          value={{ start_at: note.start_at, scheduled_at: note.scheduled_at }}
          onApply={(next) => {
            onPatch(note.id, next)
            setScheduleAnchor(null)
          }}
          onClose={() => setScheduleAnchor(null)}
        />
      )}

      {priorityAnchor && (
        <PriorityPopover
          anchorEl={priorityAnchor}
          value={note.priority}
          onSelect={(next) => {
            if (next !== note.priority) onPatch(note.id, { priority: next })
            setPriorityAnchor(null)
          }}
          onClose={() => setPriorityAnchor(null)}
        />
      )}

      {lightbox && (
        <div className="modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="" className="lightbox-img-in max-h-full max-w-full rounded-lg shadow-2xl" />
        </div>
      )}
    </article>
  )
}
