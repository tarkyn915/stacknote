import {
  Check,
  ChevronLeft,
  Clock,
  Copy,
  CornerUpRight,
  MoreHorizontal,
  Palette,
  Pencil,
  Pin,
  Play,
  Tag as TagIcon,
  Trash2,
} from 'lucide-react'
import { flushSync } from 'react-dom'
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { convertTaskAtCaret, placeCaretAtEnd, toHtml, toText } from '../lib/editor'
import { startGhost } from '../lib/ghost'
import { useCanHover } from '../lib/useCanHover'
import { formatRange, formatSpan, formatTime, fullTime, parseTime, toLocalInput } from '../lib/time'
import { copyText, toast, uploadImage } from '../lib/toast'
import { COLORS, COLOR_LIST, noteColors, type Column, type Note, type NoteGroup, type NotePatch, type SaveState, type Tag } from '../types'

interface Props {
  note: Note
  columns: Column[]
  tags: Tag[]
  groups?: NoteGroup[]
  saveState?: SaveState
  autoFocus?: boolean
  boardDrag?: boolean
  muted?: boolean
  done?: boolean
  onToggleDone: (id: number) => void
  onDelete: (id: number) => void
  onManageTags: () => void
  onPatch: (id: number, patch: NotePatch) => void
  onContent: (id: number, content: string) => void
  onDragNote: (id: number | null) => void
}

type Menu = null | 'main' | 'tag' | 'time' | 'move' | 'color'

const STATUS_TEXT: Record<SaveState, string> = {
  dirty: '',
  saving: '保存中…',
  saved: '已保存',
  error: '保存失败',
}

const FOLD_LINES = 5

const Item = ({ icon, children, onClick, danger, active }: { icon: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean; active?: boolean }) => (
  <button
    className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-gray-100 ${danger ? 'text-red-500' : ''} ${active ? 'font-medium' : ''}`}
    onClick={onClick}
  >
    <span className={danger ? 'text-red-500' : 'text-gray-400'}>{icon}</span>
    {children}
  </button>
)

export function NoteCard({ note, columns, tags, groups = [], saveState, autoFocus, boardDrag, muted, done, onToggleDone, onDelete, onManageTags, onPatch, onContent, onDragNote }: Props) {
  const canHover = useCanHover()
  const editorRef = useRef<HTMLDivElement>(null)
  const dragOk = useRef(false)
  const [menu, setMenu] = useState<Menu>(null)
  const [dragging, setDragging] = useState(false)
  const [focused, setFocused] = useState(false)
  const [editing, setEditing] = useState(!!autoFocus)
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const { hex, ink } = noteColors(note, columns, tags)
  const pinkNote = hex === COLORS.pink.hex
  const tag = tags.find((t) => t.id === note.tag)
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
    startGhost(e, e.currentTarget, 8)
    setDragging(true)
    onDragNote(note.id)
  }

  const startEdit = () => {
    setMenu(null)
    flushSync(() => setEditing(true))
    placeCaretAtEnd(editorRef.current!)
  }

  const panel = (title: string, children: ReactNode) => (
    <>
      <button className="flex w-full items-center gap-1 px-2 py-1.5 text-left text-gray-400 hover:text-gray-700" onClick={() => setMenu('main')}>
        <ChevronLeft size={13} />
        {title}
      </button>
      <div className="border-t border-gray-100 pt-1">{children}</div>
    </>
  )

  const choice = (label: string, selected: boolean, onClick: () => void, dot?: string) => (
    <button className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-gray-100 ${selected ? 'font-medium' : ''}`} onClick={onClick}>
      {dot !== undefined && <span className="h-2.5 w-2.5 rounded-full ring-1 ring-black/10" style={{ backgroundColor: dot }} />}
      {label}
    </button>
  )

  return (
    <article
      draggable={boardDrag}
      onDragStart={boardDrag ? handleDragStart : undefined}
      onDragEnd={() => {
        setDragging(false)
        onDragNote(null)
      }}
      className={`note ${pinkNote ? 'note-pink' : ''} relative rounded-lg shadow-[0_6px_16px_-6px_rgba(0,0,0,0.25),0_1px_2px_rgba(0,0,0,0.08)] transition-[opacity,box-shadow,background-color] focus-within:shadow-[0_10px_24px_-6px_rgba(0,0,0,0.35),0_1px_2px_rgba(0,0,0,0.1)] ${
        note.in_progress ? 'ring-2 ring-sky-400' : 'ring-1 ring-white/30'
      } ${dragging || menu ? 'z-30' : ''} ${dragging ? 'opacity-40 cursor-grabbing' : muted ? 'opacity-80 hover:opacity-100' : ''}`}
      style={{ backgroundColor: hex, color: ink, ['--note-bg' as string]: hex }}
      onMouseLeave={canHover ? () => setMenu(null) : undefined}
      onMouseDown={(e) => {
        dragOk.current = !(e.target as HTMLElement).closest('button, input, select, a') && (editing || !(e.target as HTMLElement).closest('.editor'))
      }}
    >
      {menu && <div className="fixed inset-0 z-[5]" onClick={() => setMenu(null)} />}
      {menu && !canHover && <div className="fixed inset-0 z-[60] bg-black/40" onClick={() => setMenu(null)} />}

      <button
        title={done ? '标记为未完成' : '标记为已完成'}
        data-done={done}
        className={`done-check absolute left-2 top-[31px] z-10 flex h-4 w-4 items-center justify-center rounded-full border-[1.5px] ${
          done ? 'border-white bg-white/90 text-gray-900' : 'border-white/60 bg-black/10 hover:border-white hover:bg-black/20'
        }`}
        onClick={() => onToggleDone(note.id)}
      >
        {done && <Check size={11} strokeWidth={3} />}
      </button>

      <div data-handle title={boardDrag ? '拖动到其他列' : undefined} className={`absolute inset-x-0 top-0 z-10 h-8 ${boardDrag && !dragging ? 'cursor-grab' : ''}`}>
        <div className="pointer-events-none absolute left-8 top-2 flex items-center gap-1 text-[10px] leading-none">
          {note.in_progress && (
            <span className="flex items-center gap-1 rounded-full bg-sky-500 px-2 py-0.5 font-medium text-white">
              <span className="progress-dot h-1.5 w-1.5 rounded-full bg-white" />
              进行中
            </span>
          )}
          {tag && <span className="rounded-full bg-black/15 px-2 py-0.5">{tag.name}</span>}
        </div>

        <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5">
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
          <button className="tb-btn" title="更多" data-open={!!menu} onClick={() => setMenu((m) => (m ? null : 'main'))}>
            <MoreHorizontal size={16} />
          </button>

          {menu && (
            <div
            className={
              canHover
                ? 'absolute right-0 top-full mt-1 z-30 w-44 rounded-xl bg-white p-1.5 text-xs text-gray-700 shadow-xl ring-1 ring-black/5'
                : 'fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+12px)] z-[70] rounded-2xl bg-white p-2 text-sm text-gray-700 shadow-2xl ring-1 ring-black/5'
            }
          >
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
                    setMenu(null)
                  }}
                >
                  {note.in_progress ? '取消进行中' : '标记进行中'}
                </Item>
                <Item icon={<TagIcon size={13} />} onClick={() => setMenu('tag')}>
                  标签
                </Item>
                <Item icon={<Clock size={13} />} onClick={() => setMenu('time')}>
                  时间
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
                    choice(t?.name ?? '无标签', note.tag === (t?.id ?? null), () => (onPatch(note.id, { tag: t?.id ?? null }), setMenu(null)), t ? COLORS[t.color].hex : undefined),
                  )}
                  <button className="w-full px-2 py-1.5 text-left text-gray-400 hover:text-gray-700" onClick={() => (setMenu(null), onManageTags())}>
                    管理标签…
                  </button>
                </>
              ))}

            {menu === 'move' && panel('移至', <div className="max-h-[50dvh] overflow-y-auto">{columns.map((c) => (
              <div key={c.id}>
                {choice(c.name, c.id === note.status && !note.group_id, () => (onPatch(note.id, { status: c.id, group_id: null }), setMenu(null)))}
                {c.color !== 'green' && groups.filter((group) => group.column_id === c.id).map((group) => (
                  <div key={group.id} className="pl-3">{choice(`↳ ${group.name}`, note.status === c.id && note.group_id === group.id, () => (onPatch(note.id, { status: c.id, group_id: group.id }), setMenu(null)))}</div>
                ))}
              </div>
            ))}</div>)}

            {menu === 'color' &&
              panel('颜色', (
                <div className="flex flex-wrap gap-1.5 px-2 py-1.5">
                  <button
                    title="跟随列"
                    className={`h-5 w-5 rounded-full bg-gradient-to-br from-amber-400 via-sky-300 to-emerald-500 ring-1 ring-black/10 ${note.color === 'auto' ? 'ring-2 ring-gray-700' : ''}`}
                    onClick={() => (onPatch(note.id, { color: 'auto' }), setMenu(null))}
                  />
                  {COLOR_LIST.map((c) => (
                    <button
                      key={c}
                      className={`h-5 w-5 rounded-full ring-1 ring-black/10 ${c === note.color ? 'ring-2 ring-gray-700' : ''}`}
                      style={{ backgroundColor: COLORS[c].hex }}
                      onClick={() => (onPatch(note.id, { color: c }), setMenu(null))}
                    />
                  ))}
                </div>
              ))}

            {menu === 'time' &&
              panel('时间', (
                <div className="flex flex-col gap-1.5 px-2 py-1.5 text-[11px] text-gray-600">
                  {(['start_at', 'scheduled_at'] as const).map((key) => (
                    <label key={key} className="flex items-center justify-between gap-2">
                      <span>{key === 'start_at' ? '开始' : '截止'}</span>
                      <input
                        key={note[key] ?? 'none'}
                        type="datetime-local"
                        defaultValue={note[key] ? toLocalInput(note[key]) : ''}
                        className="rounded border-0 bg-gray-50 px-1 py-0.5 text-[11px] text-gray-700 outline-none ring-1 ring-gray-200 focus:ring-amber-400"
                        onChange={(e) => e.target.value && onPatch(note.id, { [key]: new Date(e.target.value).toISOString() })}
                      />
                    </label>
                  ))}
                  {range && (
                    <button className="self-end text-gray-400 hover:text-red-500" onClick={() => (onPatch(note.id, { start_at: null, scheduled_at: null }), setMenu(null))}>
                      清除时间
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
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
        <span className={`opacity-50 ${expired ? '!opacity-100 text-orange-600' : ''}`}>{range}</span>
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

      {lightbox && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="" className="max-h-full max-w-full rounded-lg" />
        </div>
      )}
    </article>
  )
}
