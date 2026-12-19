import type { DragEvent as ReactDragEvent } from 'react'

let ghost: HTMLElement | null = null
let tilt = 0
let target = 0
let maxTilt = 0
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
const place = () => ghost?.style.setProperty('transform', `translate(${x}px, ${y}px) rotate(${tilt.toFixed(2)}deg)`)

const tick = () => {
  tilt += (target - tilt) * 0.12
  target *= 0.95
  place()
  if (ghost) raf = requestAnimationFrame(tick)
}

const follow = (e: DragEvent) => {
  x = e.clientX - offX
  y = e.clientY - offY
  place()
  const dt = Math.max(e.timeStamp - lastT, 1)
  vel = vel * 0.6 + ((e.clientX - lastX) / dt) * 16 * 0.4
  target = Math.abs(vel) < 0.4 ? 0 : Math.max(-maxTilt, Math.min(maxTilt, vel * 1.6))
  lastX = e.clientX
  lastT = e.timeStamp
}

export function startGhost(e: ReactDragEvent<HTMLElement>, el: HTMLElement, maxDeg = 0) {
  const rect = el.getBoundingClientRect()
  maxTilt = maxDeg
  tilt = target = 0
  offX = e.clientX - rect.left
  offY = e.clientY - rect.top
  x = rect.left
  y = rect.top
  lastX = e.clientX
  lastT = e.timeStamp
  vel = 0
  ghost = el.cloneNode(true) as HTMLElement
  ghost.className = 'drag-ghost'
  ghost.style.cssText = `${el.style.cssText};width:${rect.width}px;height:${rect.height}px;background-color:${getComputedStyle(el).backgroundColor}`
  place()
  document.body.appendChild(ghost)
  e.dataTransfer.setDragImage(blankImage(), 0, 0)
  document.addEventListener('dragover', follow, true)
  window.addEventListener('dragend', endGhost, true)
  window.addEventListener('drop', endGhost, true)
  raf = requestAnimationFrame(tick)
}

const ghostState = { x: 0, y: 0, tilt: 0, active: false }

// Reports where the desktop ghost landed and clears the pending drop so it is only animated once.
export const consumeGhostDrop = () => {
  if (!ghostState.active) return null
  ghostState.active = false
  return { x: ghostState.x, y: ghostState.y, tilt: ghostState.tilt }
}

export function endGhost(e?: Event) {
  document.removeEventListener('dragover', follow, true)
  window.removeEventListener('dragend', endGhost, true)
  window.removeEventListener('drop', endGhost, true)
  cancelAnimationFrame(raf)
  Object.assign(ghostState, { x, y, tilt, active: e?.type === 'drop' })
  ghost?.remove()
  ghost = null
}
