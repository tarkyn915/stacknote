import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { COLORS, COLOR_LIST, type Paint, type Tag } from '../types'
import { Modal } from './Modal'

interface Props {
  tags: Tag[]
  onChange: (tags: Tag[]) => void
  onClose: () => void
}

export function TagsModal({ tags: initial, onChange, onClose }: Props) {
  const [tags, setTags] = useState(initial)
  const [name, setName] = useState('')
  const [color, setColor] = useState<Paint>('purple')

  const commit = (next: Tag[]) => {
    setTags(next)
    onChange(next)
  }

  return (
    <Modal title="管理标签" onClose={onClose}>
      <div className="flex flex-col gap-1 p-2">
        {tags.map((t) => (
          <div key={t.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-gray-50">
            <button
              title="切换颜色"
              className="h-4 w-4 shrink-0 rounded-full ring-1 ring-black/20"
              style={{ backgroundColor: COLORS[t.color].hex }}
              onClick={() => commit(tags.map((x) => (x.id === t.id ? { ...x, color: COLOR_LIST[(COLOR_LIST.indexOf(x.color) + 1) % COLOR_LIST.length] } : x)))}
            />
            <input
              value={t.name}
              maxLength={20}
              className="w-full flex-1 border-0 bg-transparent text-sm text-gray-700 outline-none focus:ring-1 focus:ring-amber-400"
              onChange={(e) => commit(tags.map((x) => (x.id === t.id ? { ...x, name: e.target.value } : x)))}
            />
            <button title="删除标签" className="text-gray-300 hover:text-red-500" onClick={() => commit(tags.filter((x) => x.id !== t.id))}>
              <X size={14} />
            </button>
          </div>
        ))}
        <form
          className="mt-2 flex items-center gap-2 border-t border-gray-100 px-2 pt-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            commit([...tags, { id: `t${Date.now().toString(36)}`, name: name.trim(), color }])
            setName('')
          }}
        >
          <button
            type="button"
            title="新标签颜色"
            className="h-4 w-4 shrink-0 rounded-full ring-1 ring-black/20"
            style={{ backgroundColor: COLORS[color].hex }}
            onClick={() => setColor(COLOR_LIST[(COLOR_LIST.indexOf(color) + 1) % COLOR_LIST.length])}
          />
          <input
            value={name}
            maxLength={20}
            placeholder="新标签名称"
            className="w-full flex-1 border-0 bg-transparent text-sm text-gray-700 outline-none placeholder:text-gray-400 focus:ring-1 focus:ring-amber-400"
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-1 text-[11px] text-amber-900 hover:bg-amber-300">
            <Plus size={12} />
            添加
          </button>
        </form>
      </div>
    </Modal>
  )
}
