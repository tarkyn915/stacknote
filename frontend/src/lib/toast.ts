import { api } from './api'

type Listener = (msg: string, undo?: () => void) => void

let listener: Listener | null = null
let timer: ReturnType<typeof setTimeout> | undefined

export const toast = (message: string, undo?: () => void) => {
  clearTimeout(timer)
  listener?.(message, undo)
  if (!undo) timer = setTimeout(() => listener?.(''), 1500)
}

export const subscribeToast = (fn: Listener) => {
  listener = fn
  return () => {
    if (listener === fn) listener = null
    clearTimeout(timer)
  }
}

export const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const input = document.createElement('textarea')
    input.value = text
    input.style.position = 'fixed'
    input.style.opacity = '0'
    document.body.append(input)
    input.select()
    const copied = document.execCommand('copy')
    input.remove()
    if (!copied) return toast('复制失败')
  }
  toast('已复制')
}

export const uploadImage = async (file: Blob): Promise<string> => {
  const { url } = await api.upload(file)
  return `![img](${url})`
}
