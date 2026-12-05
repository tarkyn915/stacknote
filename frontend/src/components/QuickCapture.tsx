import { Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Column } from '../types'
import { toast, uploadImage } from '../lib/toast'

export function QuickCapture({ columns, onClose, onSubmit }: { columns: Column[]; onClose: () => void; onSubmit: (text: string, status: string) => void }) {
  const [text, setText] = useState('')
  const [status, setStatus] = useState(columns[0]?.id ?? '')
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    ref.current?.focus()
  }, [])

  const submit = () => {
    const value = text.trim()
    if (value) onSubmit(value, status)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex w-full max-w-lg flex-col gap-2 rounded-2xl bg-white p-4 text-gray-800 shadow-2xl">
        <textarea
          ref={ref}
          value={text}
          rows={3}
          placeholder="快速记一条…（回车提交，Shift+回车换行，Esc 取消）"
          className="resize-none rounded-lg border-0 bg-gray-50 px-3 py-2 text-sm outline-none ring-1 ring-gray-200 focus:ring-amber-400"
          onPaste={async (e) => {
            const image = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'))
            if (!image) return
            e.preventDefault()
            const input = e.currentTarget
            const { selectionStart, selectionEnd } = input
            try {
              const md = await uploadImage(image)
              setText((v) => v.slice(0, selectionStart) + md + v.slice(selectionEnd))
            } catch {
              toast('图片上传失败')
            }
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
            if (e.key === 'Escape') onClose()
          }}
        />
        <div className="flex items-center justify-between">
          <select value={status} className="rounded bg-gray-100 px-2 py-1 text-xs text-gray-600 outline-none" onChange={(e) => setStatus(e.target.value)}>
            {columns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button className="flex items-center gap-1 rounded-full bg-amber-400 px-3 py-1.5 text-xs text-amber-900 hover:bg-amber-300" onClick={submit}>
            <Send size={12} />
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
