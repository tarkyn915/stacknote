let ghost: HTMLElement | null = null
let origin: HTMLElement | null = null
let ghostWidth = 0
let ghostHeight = 0
let lastX = 0
let lastY = 0
let suppressClick = false
let ended: () => void = () => {}

// The preview is shrunk and lifted above the finger so the drop target underneath stays visible.
const PREVIEW_SCALE = 0.6
const PREVIEW_LIFT = 24

const touchDragState = { active: false, x: 0, y: 0 }

// Reports where the finger released and clears the pending drop so it is only animated once.
export const consumeTouchDrop = () => {
  if (!touchDragState.active) return null
  touchDragState.active = false
  return { x: touchDragState.x, y: touchDragState.y, tilt: 0, scale: PREVIEW_SCALE }
}

// Preview position on screen, measured from its scaled top-left corner, so FLIP can start the card there.
const previewLeft = () => {
  const half = (ghostWidth * PREVIEW_SCALE) / 2
  return Math.min(Math.max(lastX - half, 8), window.innerWidth - half * 2 - 8)
}
const previewTop = () => Math.max(lastY - PREVIEW_LIFT - ghostHeight * PREVIEW_SCALE, 8)

const place = () => {
  if (!ghost) return
  const left = previewLeft()
  const top = previewTop()
  const centerX = left + (ghostWidth * PREVIEW_SCALE) / 2 - ghostWidth / 2
  const centerY = top + (ghostHeight * PREVIEW_SCALE) / 2 - ghostHeight / 2
  ghost.style.transform = `translate(${centerX}px, ${centerY}px) scale(${PREVIEW_SCALE})`
  touchDragState.x = left
  touchDragState.y = top
}

const hit = (x: number, y: number) => {
  const previous = ghost?.style.pointerEvents
  if (ghost) ghost.style.pointerEvents = 'none'
  const el = document.elementFromPoint(x, y)
  if (ghost) ghost.style.pointerEvents = previous ?? ''
  return el
}

const emit = (type: 'dragover' | 'drop', el: Element | null, x: number, y: number) => {
  if (!el) return
  try {
    el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: new DataTransfer() }))
  } catch {
    // Browsers without a DragEvent constructor never reach start(), so this is only a guard.
  }
}

const swallow = (event: Event) => {
  if (!suppressClick) return
  event.preventDefault()
  event.stopPropagation()
}

const stop = (dropped = false) => {
  window.removeEventListener('pointermove', move, true)
  window.removeEventListener('pointerup', up, true)
  window.removeEventListener('pointercancel', cancel, true)
  const current = ghost
  ghost = null
  origin = null
  if (current) {
    if (dropped) {
      current.remove()
    } else {
      current.style.transition = 'opacity 300ms ease-out'
      current.style.opacity = '0'
      const cleanup = () => current.remove()
      current.addEventListener('transitionend', cleanup, { once: true })
      setTimeout(cleanup, 360)
    }
  }
  // The click that follows pointerup arrives after cleanup, so release the guard on the next tick.
  setTimeout(() => {
    window.removeEventListener('click', swallow, true)
    suppressClick = false
  }, 0)
  ended()
}

function move(event: PointerEvent) {
  if (!origin) return
  event.preventDefault()
  lastX = event.clientX
  lastY = event.clientY
  place()
  emit('dragover', hit(lastX, lastY), lastX, lastY)
}

function up(event: PointerEvent) {
  if (!origin) return
  event.preventDefault()
  lastX = event.clientX
  lastY = event.clientY
  touchDragState.active = true
  place()
  emit('drop', hit(lastX, lastY), lastX, lastY)
  stop(true)
}

function cancel() {
  touchDragState.active = false
  stop(false)
}

// Turns a long press into the dragover/drop stream the desktop path already handles.
// Returns false, without side effects, when the browser cannot build synthetic drag events.
export function startTouchDrag(el: HTMLElement, event: PointerEvent, onEnd: () => void): boolean {
  try {
    new DragEvent('dragover', { dataTransfer: new DataTransfer() })
  } catch {
    return false
  }
  ended = onEnd
  const rect = el.getBoundingClientRect()
  ghostWidth = rect.width
  ghostHeight = rect.height
  lastX = event.clientX
  lastY = event.clientY
  origin = el
  ghost = el.cloneNode(true) as HTMLElement
  ghost.removeAttribute('data-dragging')
  ghost.classList.remove('opacity-40', 'cursor-grabbing', 'note-landed', 'z-30')
  ghost.classList.add('drag-ghost')
  ghost.style.width = `${rect.width}px`
  ghost.style.height = `${rect.height}px`
  ghost.style.backgroundColor = getComputedStyle(el).backgroundColor
  ghost.style.transition = 'opacity 260ms ease-out'
  ghost.style.opacity = '0.15'
  document.body.appendChild(ghost)
  place()
  const activeGhost = ghost
  requestAnimationFrame(() => {
    if (ghost === activeGhost) activeGhost.style.opacity = '0.9'
  })
  suppressClick = true

  window.addEventListener('pointermove', move, { capture: true, passive: false })
  window.addEventListener('pointerup', up, { capture: true })
  window.addEventListener('pointercancel', cancel, { capture: true })
  window.addEventListener('click', swallow, true)
  navigator.vibrate?.(10)
  return true
}
