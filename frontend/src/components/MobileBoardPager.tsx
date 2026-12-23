import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode, type TouchEvent } from 'react'
import type { ColumnView } from '../lib/board'
import { COLORS, type Column } from '../types'

interface Props {
  board: ColumnView[]
  activeColumnId: string
  draggingNote: boolean
  onSelectColumn: (id: string) => void
  onTabDragOver: (colId: string) => void
  onTabDragLeave: (colId: string) => void
  onTabDrop: (col: Column, e: DragEvent<HTMLElement>) => void
  renderColumn: (view: ColumnView) => ReactNode
}

interface TransitionState {
  trackedId: string
  trackedIndex: number
  prevId: string | null
  dir: 1 | -1
  seq: number
  animating: boolean
}

const PILL_TRANSITION =
  'transform 300ms cubic-bezier(0.34, 1.24, 0.64, 1), width 300ms cubic-bezier(0.34, 1.24, 0.64, 1), opacity 180ms ease, box-shadow 260ms ease'
const DECK_MS = 320
const SWIPE_THRESHOLD = 52

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function MobileBoardPager({
  board,
  activeColumnId,
  draggingNote,
  onSelectColumn,
  onTabDragOver,
  onTabDragLeave,
  onTabDrop,
  renderColumn,
}: Props) {
  const activeIndex = Math.max(0, board.findIndex((view) => view.column.id === activeColumnId))
  const activeView = board[activeIndex] ?? board[0]
  const activeAccent = activeView ? COLORS[activeView.column.color].hex : COLORS.yellow.hex

  const [transition, setTransition] = useState<TransitionState>(() => ({
    trackedId: activeColumnId,
    trackedIndex: activeIndex,
    prevId: null,
    dir: 1,
    seq: 0,
    animating: false,
  }))

  if (transition.trackedId !== activeColumnId) {
    const dir: 1 | -1 = activeIndex >= transition.trackedIndex ? 1 : -1
    setTransition({
      trackedId: activeColumnId,
      trackedIndex: activeIndex,
      prevId: transition.trackedId,
      dir,
      seq: transition.seq + 1,
      animating: true,
    })
  } else if (transition.trackedIndex !== activeIndex) {
    setTransition((cur) => ({ ...cur, trackedIndex: activeIndex }))
  }

  const stripRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const activePaneRef = useRef<HTMLDivElement>(null)
  const tabEls = useRef<Map<string, HTMLButtonElement>>(new Map())
  const scrollPositions = useRef<Map<string, number>>(new Map())
  const pillReadyRef = useRef(false)
  const swipeRef = useRef<{
    startX: number
    startY: number
    dx: number
    axis: 'none' | 'x' | 'y'
  } | null>(null)

  const placeIndicator = useCallback(
    (colId: string, animate: boolean) => {
      const indicator = indicatorRef.current
      const btn = tabEls.current.get(colId)
      if (!indicator || !btn) return
      indicator.style.transition = animate && !prefersReducedMotion() ? PILL_TRANSITION : 'none'
      indicator.style.transform = `translate3d(${btn.offsetLeft}px, 0, 0)`
      indicator.style.width = `${btn.offsetWidth}px`
      indicator.style.opacity = '1'
    },
    [],
  )

  // End the deck transition cleanly so settled DOM has transform: none.
  useEffect(() => {
    if (!transition.animating) return
    const ms = prefersReducedMotion() ? 0 : DECK_MS + 20
    const timer = setTimeout(() => {
      setTransition((cur) => (cur.animating ? { ...cur, prevId: null, animating: false } : cur))
    }, ms)
    return () => clearTimeout(timer)
  }, [transition.animating, transition.seq])

  // Position sliding pill and scroll active tab smoothly into center view.
  useLayoutEffect(() => {
    const first = !pillReadyRef.current
    pillReadyRef.current = true
    placeIndicator(activeColumnId, !first)
    const btn = tabEls.current.get(activeColumnId)
    if (btn) {
      btn.scrollIntoView({
        behavior: first || prefersReducedMotion() ? 'auto' : 'smooth',
        inline: 'center',
        block: 'nearest',
      })
    }
  }, [activeColumnId, board, placeIndicator])

  // Restore saved vertical scroll position for the active column.
  useLayoutEffect(() => {
    const scroller = activePaneRef.current?.querySelector<HTMLElement>('.board-scroll')
    if (!scroller) return
    const saved = scrollPositions.current.get(activeColumnId)
    if (saved !== undefined) scroller.scrollTop = saved
  }, [activeColumnId])

  // Keep pill aligned on container resize.
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const observer = new ResizeObserver(() => placeIndicator(activeColumnId, false))
    observer.observe(strip)
    return () => observer.disconnect()
  }, [activeColumnId, placeIndicator])

  const saveCurrentScroll = () => {
    const scroller = activePaneRef.current?.querySelector<HTMLElement>('.board-scroll')
    if (scroller) scrollPositions.current.set(activeColumnId, scroller.scrollTop)
  }

  const selectColumn = (id: string) => {
    if (id === activeColumnId) return
    saveCurrentScroll()
    onSelectColumn(id)
  }

  const resetSwipeStyle = (animate: boolean) => {
    const pane = activePaneRef.current
    if (!pane) return
    if (!animate || prefersReducedMotion()) {
      pane.style.transition = ''
      pane.style.transform = ''
      return
    }
    pane.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
    pane.style.transform = 'translate3d(0, 0, 0) scale(1)'
    const cleanup = () => {
      pane.style.transition = ''
      pane.style.transform = ''
    }
    pane.addEventListener('transitionend', cleanup, { once: true })
  }

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (draggingNote || e.touches.length !== 1) return
    const target = e.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return
    const touch = e.touches[0]
    swipeRef.current = { startX: touch.clientX, startY: touch.clientY, dx: 0, axis: 'none' }
  }

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const state = swipeRef.current
    if (!state || draggingNote || e.touches.length !== 1) return
    const touch = e.touches[0]
    const dx = touch.clientX - state.startX
    const dy = touch.clientY - state.startY
    if (state.axis === 'none') {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return
      state.axis = Math.abs(dx) > Math.abs(dy) * 1.35 ? 'x' : 'y'
    }
    if (state.axis !== 'x') return
    state.dx = dx
    const atEdge = (dx > 0 && activeIndex === 0) || (dx < 0 && activeIndex === board.length - 1)
    const damp = atEdge ? 0.14 : 0.34
    const offset = Math.max(-96, Math.min(96, dx * damp))
    const scale = 1 - Math.min(Math.abs(offset), 96) * 0.00055
    const pane = activePaneRef.current
    if (pane) {
      pane.style.transition = 'none'
      pane.style.transform = `translate3d(${offset}px, 0, 0) scale(${scale})`
    }
  }

  const handleTouchEnd = () => {
    const state = swipeRef.current
    swipeRef.current = null
    if (!state || state.axis !== 'x') return
    if (Math.abs(state.dx) >= SWIPE_THRESHOLD) {
      const nextIndex = state.dx < 0 ? activeIndex + 1 : activeIndex - 1
      const target = board[nextIndex]
      if (target) {
        resetSwipeStyle(false)
        selectColumn(target.column.id)
        return
      }
    }
    resetSwipeStyle(true)
  }

  const prevView = transition.animating && transition.prevId
    ? board.find((v) => v.column.id === transition.prevId) ?? null
    : null

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div
        ref={stripRef}
        style={{ ['--tab-accent' as string]: activeAccent }}
        className="mobile-tab-strip relative flex w-full shrink-0 gap-1 overflow-x-auto rounded-xl bg-white/60 p-1"
      >
        <span
          ref={indicatorRef}
          aria-hidden="true"
          className="mobile-tab-indicator pointer-events-none absolute bottom-1 top-1 left-0 rounded-lg opacity-0"
        />
        {board.map(({ column: c, count }) => {
          const active = activeColumnId === c.id
          return (
            <button
              key={c.id}
              ref={(el) => {
                if (el) tabEls.current.set(c.id, el)
                else tabEls.current.delete(c.id)
              }}
              type="button"
              aria-pressed={active}
              className={`relative z-[1] flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs transition-colors duration-200 ${
                active ? 'font-medium text-white' : 'text-gray-500'
              }`}
              onClick={() => selectColumn(c.id)}
              onDragOver={(e) => {
                if (!draggingNote) return
                e.preventDefault()
                onTabDragOver(c.id)
              }}
              onDragLeave={() => onTabDragLeave(c.id)}
              onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onTabDrop(c, e)
              }}
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full transition-all duration-200 ${active ? 'scale-110' : 'scale-100'}`}
                style={{
                  backgroundColor: COLORS[c.color].hex,
                  boxShadow: active ? `0 0 8px ${COLORS[c.color].hex}` : undefined,
                }}
              />
              <span>{c.name}</span>
              <span className={`tabular-nums transition-opacity duration-200 ${active ? 'opacity-80' : 'opacity-50'}`}>{count}</span>
            </button>
          )
        })}
      </div>

      <div
        ref={stageRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => {
          swipeRef.current = null
          resetSwipeStyle(true)
        }}
        style={{ ['--deck-accent' as string]: activeAccent }}
        className="mobile-deck-stage relative min-h-0 flex-1 overflow-hidden rounded-xl"
      >
        {prevView && (
          <div
            key={`exit-${prevView.column.id}-${transition.seq}`}
            aria-hidden="true"
            className={`mobile-deck-layer pointer-events-none absolute inset-0 overflow-hidden rounded-xl ${
              transition.dir > 0 ? 'deck-exit-left' : 'deck-exit-right'
            }`}
          >
            {renderColumn(prevView)}
          </div>
        )}

        {activeView && (
          <div
            ref={activePaneRef}
            key={activeView.column.id}
            className={`mobile-deck-layer relative h-full w-full overflow-hidden rounded-xl ${
              transition.animating
                ? transition.dir > 0
                  ? 'deck-enter-right'
                  : 'deck-enter-left'
                : ''
            }`}
          >
            {renderColumn(activeView)}
            {transition.animating && <span aria-hidden="true" className="mobile-deck-sheen pointer-events-none absolute inset-x-0 top-0 z-20 h-[2px]" />}
          </div>
        )}
      </div>
    </div>
  )
}
