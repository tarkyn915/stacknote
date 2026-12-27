const cards = () => [...document.querySelectorAll<HTMLElement>('[data-note-id]')]

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export const snapshotCards = () => new Map(cards().map((el) => [el.dataset.noteId!, el.getBoundingClientRect()]))

export function flipCards(before: Map<string, DOMRect>, dropped: { id: number; x: number; y: number; tilt: number; scale?: number } | null) {
  if (prefersReducedMotion()) return
  for (const el of cards()) {
    const id = el.dataset.noteId!
    const now = el.getBoundingClientRect()
    const isDropped = !!dropped && id === String(dropped.id)
    let dx = 0
    let dy = 0
    let rot = 0
    let scale = 1
    if (isDropped) {
      dx = dropped.x - now.left
      dy = dropped.y - now.top
      rot = dropped.tilt
      scale = dropped.scale ?? 1
    } else if (before.has(id)) {
      dx = before.get(id)!.left - now.left
      dy = before.get(id)!.top - now.top
    }
    if (!isDropped && !dx && !dy && !rot && scale === 1) continue

    el.style.transition = 'none'
    el.style.transformOrigin = 'top left'
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${rot}deg) scale(${scale})`
    if (isDropped) el.style.opacity = '0.35'
    el.getBoundingClientRect()

    el.style.transition = isDropped
      ? 'transform 380ms cubic-bezier(0.22, 1, 0.36, 1), opacity 340ms ease-out'
      : 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1)'
    el.style.transform = ''
    if (isDropped) {
      el.style.opacity = '1'
      const note = el.querySelector<HTMLElement>('.note')
      if (note) {
        note.classList.remove('note-landed')
        void note.offsetWidth
        note.classList.add('note-landed')
        const clearPulse = () => note.classList.remove('note-landed')
        note.addEventListener('animationend', clearPulse, { once: true })
        setTimeout(clearPulse, 740)
      }
    }

    const cleanup = () => {
      el.style.transition = ''
      el.style.transformOrigin = ''
      el.style.opacity = ''
    }
    el.addEventListener('transitionend', cleanup, { once: true })
    setTimeout(cleanup, 440)
  }
}
