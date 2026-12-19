const cards = () => [...document.querySelectorAll<HTMLElement>('[data-note-id]')]

export const snapshotCards = () => new Map(cards().map((el) => [el.dataset.noteId!, el.getBoundingClientRect()]))

export function flipCards(before: Map<string, DOMRect>, dropped: { id: number; x: number; y: number; tilt: number; scale?: number } | null) {
  for (const el of cards()) {
    const id = el.dataset.noteId!
    const now = el.getBoundingClientRect()
    let dx = 0
    let dy = 0
    let rot = 0
    let scale = 1
    if (dropped && id === String(dropped.id)) {
      dx = dropped.x - now.left
      dy = dropped.y - now.top
      rot = dropped.tilt
      scale = dropped.scale ?? 1
    } else if (before.has(id)) {
      dx = before.get(id)!.left - now.left
      dy = before.get(id)!.top - now.top
    }
    if (!dx && !dy && !rot && scale === 1) continue
    el.style.transition = 'none'
    el.style.transformOrigin = 'top left'
    el.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot}deg) scale(${scale})`
    el.getBoundingClientRect()
    el.style.transition = 'transform 340ms cubic-bezier(0.2, 0.9, 0.25, 1.1)'
    el.style.transform = ''
    el.addEventListener('transitionend', () => ((el.style.transition = ''), (el.style.transformOrigin = '')), { once: true })
  }
}
