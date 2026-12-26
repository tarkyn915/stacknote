import { Check, Flag, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PRIORITIES, PRIORITY_LIST, type Priority } from '../types'

interface PopoverProps {
  anchorEl: HTMLElement | null
  value: Priority | null
  onSelect: (next: Priority | null) => void
  onClose: () => void
}

export function PriorityPopover({ anchorEl, value, onSelect, onClose }: PopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = popoverRef.current
    if (!el) return
    const place = () => {
      const margin = 12
      const rect = el.getBoundingClientRect()
      const anchor = anchorEl?.getBoundingClientRect()
      if (!anchor) {
        el.style.left = `${Math.max(margin, (window.innerWidth - rect.width) / 2)}px`
        el.style.top = `${Math.max(margin, (window.innerHeight - rect.height) / 2)}px`
        el.style.visibility = 'visible'
        return
      }
      const spaceBelow = window.innerHeight - anchor.bottom - margin
      const spaceAbove = anchor.top - margin
      let top = anchor.bottom + 6
      if (spaceBelow < rect.height && spaceAbove > spaceBelow) {
        top = Math.max(margin, anchor.top - rect.height - 6)
      } else if (top + rect.height > window.innerHeight - margin) {
        top = Math.max(margin, window.innerHeight - rect.height - margin)
      }
      let left = anchor.left
      if (left + rect.width > window.innerWidth - margin) {
        left = window.innerWidth - rect.width - margin
      }
      el.style.left = `${Math.max(margin, left)}px`
      el.style.top = `${top}px`
      el.style.visibility = 'visible'
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchorEl])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[75]"
        onMouseDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }}
      />
      <div
        ref={popoverRef}
        role="menu"
        aria-label="选择事件等级"
        style={{ visibility: 'hidden' }}
        className="schedule-popover popover-in fixed z-[80] flex w-40 flex-col gap-0.5 rounded-xl bg-white p-1.5 text-xs text-gray-700 shadow-2xl ring-1 ring-black/10"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {PRIORITY_LIST.map((key) => {
          const item = PRIORITIES[key]
          const selected = value === key
          return (
            <button
              key={key}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              className={`note-menu-item flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-gray-100 ${selected ? 'font-medium' : ''}`}
              onClick={() => onSelect(key)}
            >
              <span
                className="inline-flex min-w-[26px] items-center justify-center rounded px-1 py-0.5 text-[10px] font-bold leading-none text-white"
                style={{ backgroundColor: item.bg }}
              >
                {item.label}
              </span>
              <span className="flex-1">{item.name}</span>
              {selected && <Check size={13} className="shrink-0 text-amber-500" />}
            </button>
          )
        })}
        <div className="my-0.5 border-t border-gray-100" />
        <button
          type="button"
          role="menuitemradio"
          aria-checked={value === null}
          className={`note-menu-item flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-gray-500 hover:bg-gray-100 ${value === null ? 'font-medium' : ''}`}
          onClick={() => onSelect(null)}
        >
          <span className="inline-flex min-w-[26px] items-center justify-center text-gray-400">—</span>
          <span className="flex-1">无等级</span>
          {value === null && <Check size={13} className="shrink-0 text-amber-500" />}
        </button>
      </div>
    </>,
    document.body,
  )
}

interface ButtonProps {
  value: Priority | null
  onChange: (next: Priority | null) => void
  disabled?: boolean
  onOpenChange?: (open: boolean) => void
  onAfterClose?: () => void
}

export function PriorityButton({ value, onChange, disabled, onOpenChange, onAfterClose }: ButtonProps) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const meta = value ? PRIORITIES[value] : null

  const close = () => {
    setAnchorEl(null)
    onOpenChange?.(false)
    onAfterClose?.()
  }

  return (
    <div className="inline-flex items-center">
      <button
        type="button"
        disabled={disabled}
        data-priority={value ?? undefined}
        data-active={!!meta || !!anchorEl}
        title={meta ? `等级：${meta.label} ${meta.name}` : '设置事件等级'}
        className="priority-trigger btn-press flex items-center gap-1 rounded-md px-2 py-1 text-xs disabled:opacity-50"
        onClick={(e) => {
          if (anchorEl) {
            close()
          } else {
            setAnchorEl(e.currentTarget)
            onOpenChange?.(true)
          }
        }}
      >
        <Flag size={11} fill={meta ? 'currentColor' : 'none'} className="shrink-0" />
        <span>{meta ? meta.label : '等级'}</span>
      </button>
      {meta && !disabled && (
        <button
          type="button"
          aria-label="清除等级"
          title="清除等级"
          className="-ml-0.5 flex h-6 w-5 shrink-0 items-center justify-center rounded-md text-gray-400 transition-colors hover:text-red-500"
          onClick={(e) => {
            e.stopPropagation()
            onChange(null)
          }}
        >
          <X size={11} />
        </button>
      )}
      {anchorEl && (
        <PriorityPopover
          anchorEl={anchorEl}
          value={value}
          onSelect={(next) => {
            onChange(next)
            close()
          }}
          onClose={close}
        />
      )}
    </div>
  )
}
