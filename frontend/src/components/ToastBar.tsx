import { useCallback, useEffect, useRef, useState } from 'react'

export function ToastBar({ msg, undo, onDone }: { msg: string; undo?: () => void; onDone: () => void }) {
  const [left, setLeft] = useState(5)
  const [paused, setPaused] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const doneRef = useRef(onDone)
  const fadeTimer = useRef<ReturnType<typeof setTimeout>>()

  useEffect(() => {
    doneRef.current = onDone
  }, [onDone])

  const fade = useCallback(() => {
    if (leaving) return
    setLeaving(true)
    fadeTimer.current = setTimeout(() => doneRef.current(), 200)
  }, [leaving])

  useEffect(() => {
    if (!undo) {
      const t = setTimeout(fade, 1500)
      return () => clearTimeout(t)
    }
    if (paused || leaving) return
    const id = setTimeout(() => {
      if (left <= 1) fade()
      else setLeft(left - 1)
    }, 1000)
    return () => clearTimeout(id)
  }, [left, paused, undo, leaving, fade])

  useEffect(() => () => clearTimeout(fadeTimer.current), [])

  const play = { animationPlayState: (paused ? 'paused' : 'running') as 'paused' | 'running' }

  return (
    <div
      className={`toast fixed bottom-[calc(env(safe-area-inset-bottom)+1.5rem)] left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 overflow-hidden rounded-full bg-gray-900/90 px-4 py-2.5 text-xs text-white shadow-xl ring-1 ring-white/10 transition-opacity duration-200 ${
        leaving ? 'opacity-0' : ''
      }`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <span className="relative">{msg}</span>
      {undo && (
        <>
          <button className="relative font-medium text-amber-300 hover:text-amber-200" onClick={undo}>
            撤回 <span className="opacity-50">{left}s</span>
          </button>
          <div className="undo-bar absolute bottom-0 left-0 h-[2px] w-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.5)]" style={play} />
        </>
      )}
    </div>
  )
}
