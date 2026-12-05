import { Eye, EyeOff, StickyNote } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, setKey } from '../lib/api'
import type { User } from '../types'

export function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [allowRegister, setAllowRegister] = useState(true)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => void api.config().then((c) => setAllowRegister(c.allowRegister), () => {}), [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (loading) return
    if (mode === 'register' && password !== confirm) {
      setError('两次输入的密码不一致')
      return
    }
    setLoading(true)
    setError('')
    try {
      const { token, user } = await (mode === 'login' ? api.login : api.register)({ username: username.trim(), password })
      setKey(token)
      onLogin(user)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '无法连接服务器')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 text-zinc-100">
      <form onSubmit={submit} className="w-full max-w-xs">
        <div className="mb-8 flex flex-col items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400 text-zinc-900 shadow-lg shadow-amber-500/20">
            <StickyNote size={24} />
          </span>
          <h1 className="text-lg font-medium tracking-[0.3em]">便 利 贴</h1>
        </div>

        <input
          autoFocus
          autoComplete="username"
          placeholder="用户名"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="mb-3 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-sm outline-none placeholder:text-zinc-600 focus:border-amber-400/60"
        />
        <div className="relative mb-3">
          <input
            type={show ? 'text' : 'password'}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            placeholder="密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 pr-10 text-sm outline-none placeholder:text-zinc-600 focus:border-amber-400/60"
          />
          <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-600 hover:text-zinc-300" onClick={() => setShow((v) => !v)}>
            {show ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
        {mode === 'register' && (
          <input
            type={show ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="确认密码"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="mb-3 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-sm outline-none placeholder:text-zinc-600 focus:border-amber-400/60"
          />
        )}

        <button
          type="submit"
          disabled={loading}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 py-2.5 text-sm font-medium text-zinc-900 transition hover:bg-amber-300 disabled:opacity-60"
        >
          {loading && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-zinc-900/30 border-t-zinc-900" />}
          {loading ? '请稍候…' : mode === 'login' ? '登录' : '注册'}
        </button>

        {error && <p className="mt-3 text-center text-xs text-red-400">{error}</p>}

        {allowRegister && (
          <p className="mt-5 text-center text-xs text-zinc-500">
            {mode === 'login' ? '还没有账户？' : '已有账户？'}
            <button type="button" className="ml-1 text-amber-400 hover:text-amber-300" onClick={() => (setMode(mode === 'login' ? 'register' : 'login'), setError(''))}>
              {mode === 'login' ? '注册' : '登录'}
            </button>
          </p>
        )}
      </form>
    </div>
  )
}
