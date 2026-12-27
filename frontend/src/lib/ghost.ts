import type { DragEvent as ReactDragEvent } from 'react'

let ghost: HTMLElement | null = null
let tilt = 0
let target = 0
let maxTilt = 0
let scale = 1
let targetScale = 1
let offX = 0
let offY = 0
let x = 0
let y = 0
let lastX = 0
let lastT = 0
let vel = 0
let raf = 0

let blank: HTMLElement | null = null
const blankImage = () => {
  if (!blank) {
    blank = document.createElement('div')
    blank.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none'
    document.body.appendChild(blank)
  }
  return blank
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

const place = () =>
  ghost?.style.setProperty(
    'transform',
    `translate3d(${x}px, ${y}px, 0) rotate(${tilt.toFixed(2)}deg) scale(${scale.toFixed(4)})`,
  )

const tick = () => {
  tilt += (target - tilt) * 0.16
  target *= 0.93
  scale += (targetScale - scale) * 0.16
  place()
  if (ghost) raf = requestAnimationFrame(tick)
}

const follow = (e: DragEvent) => {
  if (e.clientX === 0 && e.clientY === 0) return
  x = e.clientX - offX
  y = e.clientY - offY
  place()
  const dt = Math.max(e.timeStamp - lastT, 1)
  vel = vel * 0.6 + ((e.clientX - lastX) / dt) * 16 * 0.4
  target = Math.abs(vel) < 0.4 ? 0 : Math.max(-maxTilt, Math.min(maxTilt, vel * 1.35))
  lastX = e.clientX
  lastT = e.timeStamp
}

export function startGhost(e: ReactDragEvent<HTMLElement>, el: HTMLElement, maxDeg = 0) {
  if (ghost) endGhost()
  const rect = el.getBoundingClientRect()
  const reduced = prefersReducedMotion()
  maxTilt = reduced ? 0 : maxDeg
  tilt = target = 0
  scale = reduced ? 1 : 0.97
  targetScale = reduced ? 1 : 1.025
  offX = e.clientX - rect.left
  offY = e.clientY - rect.top
  x = rect.left
  y = rect.top
  lastX = e.clientX
  lastT = e.timeStamp
  vel = 0

  ghost = el.cloneNode(true) as HTMLElement
  ghost.removeAttribute('data-dragging')
  ghost.classList.remove('opacity-40', 'cursor-grabbing', 'note-landed', 'z-30')
  ghost.classList.add('drag-ghost')
  const computed = getComputedStyle(el)
  ghost.style.width = `${rect.width}px`
  ghost.style.height = `${rect.height}px`
  ghost.style.backgroundColor = computed.backgroundColor
  // Override Tailwind transition utilities on the cloned card so transform tracks the pointer with 0ms lag.
  ghost.style.transition = reduced ? 'none' : 'opacity 260ms ease-out'
  ghost.style.opacity = reduced ? '0.92' : '0.15'
  place()
  document.body.appendChild(ghost)

  if (!reduced) {
    const activeGhost = ghost
    requestAnimationFrame(() => {
      if (ghost === activeGhost) activeGhost.style.opacity = '0.92'
    })
  }

  e.dataTransfer.setDragImage(blankImage(), 0, 0)
  document.addEventListener('dragover', follow, true)
  window.addEventListener('dragend', endGhost, true)
  window.addEventListener('drop', endGhost, true)
  raf = requestAnimationFrame(tick)
}

const ghostState = { x: 0, y: 0, tilt: 0, scale: 1, active: false }

// Reports where the desktop ghost landed and clears the pending drop so it is only animated once.
export const consumeGhostDrop = () => {
  if (!ghostState.active) return null
  ghostState.active = false
  return { x: ghostState.x, y: ghostState.y, tilt: ghostState.tilt, scale: ghostState.scale }
}

const fadeOutDetached = (el: HTMLElement, lastTransform: string) => {
  if (prefersReducedMotion()) {
    el.remove()
    return
  }
  el.style.transition = 'opacity 320ms ease-out, transform 320ms cubic-bezier(0.22, 1, 0.36, 1)'
  el.style.opacity = '0'
  el.style.transform = `${lastTransform} scale(0.94)`
  const cleanup = () => el.remove()
  el.addEventListener('transitionend', cleanup, { once: true })
  setTimeout(cleanup, 380)
}

export function endGhost(e?: Event) {
  document.removeEventListener('dragover', follow, true)
  window.removeEventListener('dragend', endGhost, true)
  window.removeEventListener('drop', endGhost, true)
  cancelAnimationFrame(raf)
  const dropped = e?.type === 'drop'
  Object.assign(ghostState, { x, y, tilt, scale, active: dropped })
  const current = ghost
  ghost = null
  if (!current) return
  if (dropped) {
    current.remove()
  } else {
    fadeOutDetached(current, `translate3d(${x}px, ${y}px, 0) rotate(${tilt.toFixed(2)}deg)`)
  }
}
