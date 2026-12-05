import { Check, Copy, Download, Eye, EyeOff, KeyRound, Moon, Sun, Upload, UserPlus, Users } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { copyText, toast } from '../lib/toast'
import { fullTime } from '../lib/time'
import type { Column, User } from '../types'
import { Modal } from './Modal'

export type AccountTab = 'account' | 'api' | 'users'
export interface Preferences {
  theme: 'system' | 'light' | 'dark'
  shortcuts: boolean
}

interface Props {
  user: User
  columns: Column[]
  initialTab: AccountTab
  preferences: Preferences
  onPreferencesChange: (preferences: Preferences) => void
  beforeBackup: () => Promise<void>
  onDataImported: (message: string) => Promise<void>
  onClose: () => void
}

const labels: Record<AccountTab, string> = { account: '账号设置', api: 'API 管理', users: '用户管理' }
const field = 'w-full rounded-lg border-0 bg-gray-100 px-3 py-2 text-sm text-gray-700 outline-none ring-1 ring-transparent focus:ring-amber-400'
const submit = 'rounded-lg bg-amber-400 px-3 py-2 text-xs font-medium text-amber-950 hover:bg-amber-300 disabled:opacity-50'
type BackupPreview = { format: string; version: number; notes: unknown[]; columns: unknown[]; tags: unknown[]; images: unknown[]; preferences?: unknown }
const isBackupPreview = (value: unknown): value is BackupPreview => {
  if (!value || typeof value !== 'object') return false
  const backup = value as Partial<BackupPreview>
  return backup.format === 'sticky-notes-backup' && backup.version === 1 &&
    Array.isArray(backup.notes) && Array.isArray(backup.columns) && Array.isArray(backup.tags) && Array.isArray(backup.images)
}

export function AccountModal({ user, columns, initialTab, preferences, onPreferencesChange, beforeBackup, onDataImported, onClose }: Props) {
  const [tab, setTab] = useState<AccountTab>(initialTab)
  const [token, setToken] = useState('')
  const [tokenVisible, setTokenVisible] = useState(false)
  const [status, setStatus] = useState(columns[0]?.id ?? '')
  const [tokenError, setTokenError] = useState(false)
  const [users, setUsers] = useState<{ id: number; username: string; role: string; created_at: string }[]>([])
  const [registerOpen, setRegisterOpen] = useState(false)
  const [passwords, setPasswords] = useState({ current: '', next: '', confirm: '' })
  const [newUser, setNewUser] = useState({ username: '', password: '', confirm: '' })
  const [editing, setEditing] = useState<number | null>(null)
  const [reset, setReset] = useState({ password: '', confirm: '' })
  const [backupBusy, setBackupBusy] = useState(false)
  const [backupMessage, setBackupMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [backupDownload, setBackupDownload] = useState<{ url: string; name: string } | null>(null)
  const backupInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!backupDownload) return
    return () => {
      // Let browsers finish consuming the download, including Safari on mobile.
      setTimeout(() => URL.revokeObjectURL(backupDownload.url), 60_000)
    }
  }, [backupDownload])

  useEffect(() => {
    let live = true
    if (tab === 'api' && !token) {
      api.token().then((result) => {
        if (live) setToken(result.api_token)
      }, (err: Error) => {
        if (live) {
          setTokenError(true)
          toast(err.message)
        }
      })
    }
    if (tab === 'users' && user.role === 'admin') {
      Promise.all([api.users(), api.adminConfig()]).then(([list, config]) => {
        if (live) {
          setUsers(list)
          setRegisterOpen(config.allowRegister)
        }
      }, (err: Error) => live && toast(err.message))
    }
    return () => {
      live = false
    }
  }, [tab, user.role, token])

  const base = window.location.origin
  const curl = `curl -X POST ${base}/api/notes \\\n  -H "X-API-Token: ${token || '<API_TOKEN>'}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"content":"你的内容","status":"${status}"}'`
  const shell = `note() {\n  printf '%s' "$*" | python3 -c 'import json,sys; print(json.dumps({"content":sys.stdin.read(),"status":sys.argv[1]}))' '${status}' | \\\n    curl -sS -X POST '${base}/api/notes' \\\n      -H 'X-API-Token: ${token || '<API_TOKEN>'}' \\\n      -H 'Content-Type: application/json' --data-binary @-\n}\n# 用法：note 买牛奶`

  const changePassword = (e: FormEvent) => {
    e.preventDefault()
    if (passwords.next !== passwords.confirm) return toast('两次输入的新密码不一致')
    api.changePassword(passwords.current, passwords.next).then(() => {
      setPasswords({ current: '', next: '', confirm: '' })
      toast('密码已更新')
    }, (err: Error) => toast(err.message))
  }

  const rotateToken = () => {
    if (!window.confirm('重置后，使用旧 Token 的脚本将立即失效。确定继续？')) return
    api.rotateToken().then((result) => {
      setToken(result.api_token)
      setTokenVisible(true)
      toast('Token 已重置')
    }, (err: Error) => toast(err.message))
  }

  const createUser = (e: FormEvent) => {
    e.preventDefault()
    if (newUser.password !== newUser.confirm) return toast('两次输入的密码不一致')
    api.addUser({ username: newUser.username.trim(), password: newUser.password }).then((created) => {
      setUsers((list) => [...list, created])
      setNewUser({ username: '', password: '', confirm: '' })
      toast('用户已创建')
    }, (err: Error) => toast(err.message))
  }

  const changeRegister = (value: boolean) => {
    setRegisterOpen(value)
    api.setRegisterOpen(value).catch((err: Error) => {
      setRegisterOpen(!value)
      toast(err.message)
    })
  }

  const saveUserPassword = (e: FormEvent) => {
    e.preventDefault()
    if (reset.password !== reset.confirm) return toast('两次输入的密码不一致')
    if (editing === null) return
    api.setUserPassword(editing, reset.password).then(() => {
      setEditing(null)
      setReset({ password: '', confirm: '' })
      toast('密码已重置')
    }, (err: Error) => toast(err.message))
  }

  const exportData = async () => {
    setBackupBusy(true)
    setBackupMessage(null)
    try {
      await beforeBackup()
      const data = await api.exportData()
      const blob = new Blob([JSON.stringify({ ...data, preferences })], { type: 'application/json' })
      if (blob.size > 100 * 1024 * 1024) throw new Error('备份文件超过 100MB，请清理部分图片后再导出')
      const url = URL.createObjectURL(blob)
      const name = `sticky-notes-backup-${new Date().toISOString().slice(0, 10)}.json`
      setBackupDownload({ url, name })
      const link = document.createElement('a')
      link.href = url
      link.download = name
      document.body.append(link)
      link.click()
      link.remove()
      setBackupMessage({ text: '备份文件已生成。若未开始下载，请点击下方链接保存。', error: false })
      toast('备份文件已导出')
    } catch (err) {
      const message = err instanceof Error ? err.message : '导出失败'
      setBackupMessage({ text: message, error: true })
      toast(message)
    } finally {
      setBackupBusy(false)
    }
  }

  const importData = async (file?: File) => {
    if (!file) return
    setBackupMessage(null)
    if (file.size > 100 * 1024 * 1024) {
      const message = '备份文件不能超过 100MB'
      setBackupMessage({ text: message, error: true })
      toast(message)
      if (backupInput.current) backupInput.current.value = ''
      return
    }
    setBackupBusy(true)
    try {
      const value: unknown = JSON.parse(await file.text())
      if (!isBackupPreview(value)) throw new Error('请选择便利贴导出的有效 JSON 备份')
      const description = `${value.notes.length} 条便签、${value.columns.length} 个列、${value.tags.length} 个标签、${value.images.length} 张图片`
      if (!window.confirm(`将从「${file.name}」恢复 ${description}。当前账号现有的便签、列、标签和图片会被全部替换，确定继续吗？`)) return
      await beforeBackup()
      const result = await api.importData(value)
      let preferenceError = false
      if (value.preferences && typeof value.preferences === 'object') {
        const saved = value.preferences as Partial<Preferences>
        if ((saved.theme === 'system' || saved.theme === 'light' || saved.theme === 'dark') && typeof saved.shortcuts === 'boolean') {
          try {
            onPreferencesChange({ theme: saved.theme, shortcuts: saved.shortcuts })
          } catch {
            preferenceError = true
          }
        }
      }
      const message = preferenceError ? '数据已恢复，但浏览器未能保存偏好设置' : `恢复完成：${result.notes} 条便签、${result.images} 张图片`
      setBackupMessage({ text: message, error: preferenceError })
      toast(message)
      await onDataImported(message)
    } catch (err) {
      const message = err instanceof SyntaxError ? '备份文件不是有效的 JSON，请重新选择导出的备份文件' : err instanceof Error ? err.message : '导入失败'
      setBackupMessage({ text: message, error: true })
      toast(message)
    } finally {
      setBackupBusy(false)
      if (backupInput.current) backupInput.current.value = ''
    }
  }

  const tabs = user.role === 'admin' ? (Object.keys(labels) as AccountTab[]) : ['account', 'api'] as AccountTab[]

  return (
    <Modal title="账号与管理" onClose={() => { if (!backupBusy) onClose() }}>
      <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-gray-100 px-3 pt-2">
        {tabs.map((item) => (
          <button
            key={item}
            disabled={backupBusy}
            className={`shrink-0 border-b-2 px-3 py-2 text-xs transition-colors ${tab === item ? 'border-amber-400 font-medium text-gray-800' : 'border-transparent text-gray-400 hover:text-gray-700'}`}
            onClick={() => setTab(item)}
          >
            {labels[item]}
          </button>
        ))}
      </div>

      {tab === 'account' && (
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 text-xs text-gray-600">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-amber-300 to-orange-400 text-lg font-semibold text-amber-950 shadow-sm">
              {user.username.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-gray-800">{user.username}</p>
              <p className="mt-1 flex items-center gap-1.5">
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-800">{user.role === 'admin' ? '管理员' : '普通用户'}</span>
                <span className="text-gray-400">注册于 {fullTime(user.created_at)}</span>
              </p>
            </div>
          </div>

          <form className="space-y-2 border-t border-gray-100 pt-4" onSubmit={changePassword}>
            <h3 className="font-medium text-gray-800">修改密码</h3>
            <input className={field} type="password" required autoComplete="current-password" minLength={6} maxLength={128} placeholder="当前密码" value={passwords.current} onChange={(e) => setPasswords((p) => ({ ...p, current: e.target.value }))} />
            <input className={field} type="password" required autoComplete="new-password" minLength={6} maxLength={128} placeholder="新密码（6-128 位）" value={passwords.next} onChange={(e) => setPasswords((p) => ({ ...p, next: e.target.value }))} />
            <input className={field} type="password" required autoComplete="new-password" minLength={6} maxLength={128} placeholder="确认新密码" value={passwords.confirm} onChange={(e) => setPasswords((p) => ({ ...p, confirm: e.target.value }))} />
            <button className={submit} type="submit">更新密码</button>
          </form>

          <section className="space-y-3 border-t border-gray-100 pt-4">
            <h3 className="font-medium text-gray-800">偏好设置</h3>
            <label className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2"><Moon size={14} />主题</span>
              <select className="rounded-lg bg-gray-100 px-3 py-2 text-xs text-gray-700 outline-none ring-1 ring-transparent focus:ring-amber-400" value={preferences.theme} onChange={(e) => onPreferencesChange({ ...preferences, theme: e.target.value as Preferences['theme'] })}>
                <option value="system">跟随系统</option>
                <option value="light">浅色</option>
                <option value="dark">暗色</option>
              </select>
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="flex items-center gap-2"><Sun size={14} />快捷键（/、Ctrl+K、Alt+Space）</span>
              <input type="checkbox" checked={preferences.shortcuts} onChange={(e) => onPreferencesChange({ ...preferences, shortcuts: e.target.checked })} className="h-4 w-4 accent-amber-500" />
            </label>
          </section>

          <section className="space-y-3 border-t border-gray-100 pt-4">
            <div>
              <h3 className="font-medium text-gray-800">数据备份</h3>
              <p className="mt-1 text-[10px] leading-4 text-gray-400">备份包含便签、列、标签、图片和当前偏好设置，不包含密码或 API Token。</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button className={`${submit} flex items-center justify-center gap-1.5`} type="button" disabled={backupBusy} onClick={() => void exportData()}>
                <Download size={13} />导出数据
              </button>
              <button className="flex items-center justify-center gap-1.5 rounded-lg bg-gray-100 px-3 py-2 text-xs font-medium text-gray-700 ring-1 ring-transparent hover:ring-amber-400 disabled:opacity-50" type="button" disabled={backupBusy} onClick={() => backupInput.current?.click()}>
                <Upload size={13} />{backupBusy ? '处理中…' : '导入数据'}
              </button>
            </div>
            <input ref={backupInput} className="hidden" type="file" accept=".json,application/json" onChange={(event) => void importData(event.target.files?.[0])} />
            <p className="text-[10px] leading-4 text-gray-400">导入会覆盖当前账号数据，请先导出一份备份，并关闭其他便签页面和小组件。单个备份文件最大 100MB。</p>
            {backupMessage && <p role={backupMessage.error ? 'alert' : 'status'} className={`text-xs leading-5 ${backupMessage.error ? 'text-red-500' : 'text-gray-600'}`}>{backupMessage.text}</p>}
            {backupDownload && <a className="inline-block text-xs text-amber-700 underline underline-offset-2" href={backupDownload.url} download={backupDownload.name}>下载刚生成的备份</a>}
          </section>
        </div>
      )}

      {tab === 'api' && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs text-gray-600">
          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 font-medium text-gray-800"><KeyRound size={14} />API Token</h3>
              <button className="text-red-500 hover:text-red-600" onClick={rotateToken}>重置 Token</button>
            </div>
            <div className="flex min-h-11 items-center gap-2 rounded-lg bg-gray-900 px-3 py-2 text-gray-100">
              <code className="min-w-0 flex-1 break-all text-[11px]">{token ? (tokenVisible ? token : `${token.slice(0, 6)}...${token.slice(-5)}`) : tokenError ? '读取失败' : '读取中…'}</code>
              <button aria-label={tokenVisible ? '隐藏 Token' : '显示 Token'} className="rounded p-1 text-gray-300 hover:bg-white/10" onClick={() => setTokenVisible((v) => !v)}>{tokenVisible ? <EyeOff size={14} /> : <Eye size={14} />}</button>
              <button aria-label="复制 Token" className="rounded p-1 text-gray-300 hover:bg-white/10" onClick={() => token && void copyText(token)}><Copy size={14} /></button>
            </div>
            <p className="mt-1.5 text-[10px] text-gray-400">Token 仅用于脚本与外部 API；重置后旧 Token 会立即失效。</p>
          </section>

          <section className="border-t border-gray-100 pt-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium text-gray-800">curl 示例</h3>
              <div className="flex items-center gap-2">
                <select aria-label="目标列" value={status} className="max-w-36 rounded bg-gray-100 px-2 py-1.5 text-xs outline-none" onChange={(e) => setStatus(e.target.value)}>
                  {columns.map((col) => <option key={col.id} value={col.id}>{col.name}</option>)}
                </select>
                <button className="flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1.5 text-[11px] hover:bg-amber-100" onClick={() => void copyText(curl)}><Copy size={12} />复制</button>
              </div>
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-gray-900 p-3 text-[11px] leading-5 text-gray-200">{curl}</pre>
          </section>

          <section className="border-t border-gray-100 pt-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="font-medium text-gray-800">Shell 函数</h3>
              <button className="flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1.5 text-[11px] hover:bg-amber-100" onClick={() => void copyText(shell)}><Copy size={12} />复制</button>
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-gray-900 p-3 text-[11px] leading-5 text-gray-200">{shell}</pre>
          </section>
        </div>
      )}

      {tab === 'users' && user.role === 'admin' && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs text-gray-600">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-gray-50 px-3 py-3">
            <span><span className="block font-medium text-gray-800">开放注册</span><span className="mt-1 block text-[10px] text-gray-400">关闭后，仅管理员可新增账号</span></span>
            <input type="checkbox" checked={registerOpen} onChange={(e) => changeRegister(e.target.checked)} className="h-4 w-4 accent-amber-500" />
          </label>

          <form className="space-y-2 rounded-xl border border-gray-100 p-3" onSubmit={createUser}>
            <h3 className="mb-2 flex items-center gap-1.5 font-medium text-gray-800"><UserPlus size={14} />新增用户</h3>
            <input className={field} required minLength={2} maxLength={24} autoComplete="username" placeholder="用户名（2-24 位）" value={newUser.username} onChange={(e) => setNewUser((u) => ({ ...u, username: e.target.value }))} />
            <div className="grid gap-2 sm:grid-cols-2">
              <input className={field} required minLength={6} maxLength={128} type="password" autoComplete="new-password" placeholder="初始密码" value={newUser.password} onChange={(e) => setNewUser((u) => ({ ...u, password: e.target.value }))} />
              <input className={field} required minLength={6} maxLength={128} type="password" autoComplete="new-password" placeholder="确认密码" value={newUser.confirm} onChange={(e) => setNewUser((u) => ({ ...u, confirm: e.target.value }))} />
            </div>
            <button className={`${submit} flex items-center gap-1`} type="submit"><Check size={13} />创建账号</button>
          </form>

          <section className="border-t border-gray-100 pt-3">
            <h3 className="mb-2 flex items-center gap-1.5 font-medium text-gray-800"><Users size={14} />用户列表 · {users.length}</h3>
            <div className="divide-y divide-gray-100">
              {users.map((item) => (
                <div key={item.id} className="py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium text-gray-800">{item.username}</span>
                    <span className="text-[10px] text-gray-400">{item.role === 'admin' ? '管理员' : '用户'}</span>
                    {item.id !== user.id && <>
                      <button className="rounded px-2 py-1 text-gray-500 hover:bg-gray-100" onClick={() => { setEditing(editing === item.id ? null : item.id); setReset({ password: '', confirm: '' }) }}>重置密码</button>
                      <button className="rounded px-2 py-1 text-red-500 hover:bg-red-50" onClick={() => {
                        if (!window.confirm(`删除用户 ${item.username} 及其全部便签和图片？`)) return
                        api.deleteUser(item.id).then(() => {
                          setUsers((list) => list.filter((u) => u.id !== item.id))
                          toast('用户已删除')
                        }, (err: Error) => toast(err.message))
                      }}>删除</button>
                    </>}
                  </div>
                  <p className="mt-1 text-[10px] text-gray-400">注册于 {fullTime(item.created_at)}</p>
                  {editing === item.id && (
                    <form className="mt-2 grid gap-2 rounded-lg bg-gray-50 p-2 sm:grid-cols-[1fr_1fr_auto_auto]" onSubmit={saveUserPassword}>
                      <input className={field} type="password" required minLength={6} maxLength={128} autoComplete="new-password" placeholder="新密码" value={reset.password} onChange={(e) => setReset((p) => ({ ...p, password: e.target.value }))} />
                      <input className={field} type="password" required minLength={6} maxLength={128} autoComplete="new-password" placeholder="确认新密码" value={reset.confirm} onChange={(e) => setReset((p) => ({ ...p, confirm: e.target.value }))} />
                      <button className={submit} type="submit">保存</button>
                      <button className="px-2 text-gray-400 hover:text-gray-700" type="button" onClick={() => setEditing(null)}>取消</button>
                    </form>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </Modal>
  )
}
