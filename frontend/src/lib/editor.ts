const TASK_RE = /^(- )?\[([x ]?)\] /
const BOLD_RE = /\*\*(.+?)\*\*/g
const CODE_RE = /`([^`\n]+)`/g
const URL_RE = /https?:\/\/[^\s<>)]+/g
const IMG_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/g
const BLOCK_TAGS = /^(DIV|P|LI|UL|OL|H[1-6]|PRE|BLOCKQUOTE|SECTION|ARTICLE|HEADER|FOOTER|TD|TH)$/

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const isBlock = (node: Node) => node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.test(node.nodeName)

const inline = (s: string) =>
  escapeHtml(s)
    .replace(IMG_RE, (_, alt: string, src: string) => {
      const safe = /^(?:https?:\/\/|\/(?:api\/)?uploads\/)[^\s"'<>]+$/i.test(src)
      return safe ? `<img class="md-img" src="${src}" alt="${alt}">` : alt
    })
    .replace(BOLD_RE, '<b class="md-b">$1</b>')
    .replace(CODE_RE, '<code class="md-c">$1</code>')
    .replace(URL_RE, '<a class="md-a" href="$&" target="_blank" rel="noopener noreferrer">$&</a>')

export function toHtml(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const m = line.match(TASK_RE)
      if (m) {
        const done = m[2] === 'x'
        return `<div${done ? ' class="done"' : ''}><span class="task" contenteditable="false" data-task="${done ? 'x' : ''}"></span>${inline(line.slice(m[0].length))}</div>`
      }
      return line ? `<div>${inline(line)}</div>` : '<div><br></div>'
    })
    .join('')
}

function inlineText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (node.nodeName === 'BR') return '\n'
  const el = node as HTMLElement
  if (el.dataset.task !== undefined) return el.dataset.task === 'x' ? '[x] ' : '[ ] '
  let out = ''
  node.childNodes.forEach((child) => (out += inlineText(child)))
  if (el.classList.contains('md-b')) return `**${out}**`
  if (el.classList.contains('md-c')) return `\`${out}\``
  if (el.classList.contains('md-img')) return `![${(el as HTMLImageElement).alt}](${el.getAttribute('src')})`
  return out
}

export function toText(root: Node): string {
  const lines: string[] = []
  let current = ''
  let touched = false
  root.childNodes.forEach((child) => {
    if (isBlock(child)) {
      if (touched || current) lines.push(current)
      current = ''
      touched = false
      const onlyBr = child.childNodes.length === 1 && child.firstChild?.nodeName === 'BR'
      lines.push(onlyBr ? '' : inlineText(child))
    } else if (child.nodeName === 'BR') {
      lines.push(current)
      current = ''
      touched = true
    } else {
      current += inlineText(child)
      touched = true
    }
  })
  if (touched || current) lines.push(current)
  const text = lines.join('\n')
  return text.trim() ? text : ''
}

export function convertTaskAtCaret(editor: HTMLElement): boolean {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return false
  const range = selection.getRangeAt(0)
  const node = range.startContainer
  if (node.nodeType !== Node.TEXT_NODE || !editor.contains(node)) return false

  const before = (node.textContent ?? '').slice(0, range.startOffset)
  const m = before.match(/^(\s*(?:- )?)\[(x?)\] $/)
  if (!m) return false

  const marker = document.createRange()
  marker.setStart(node, range.startOffset - m[0].length + m[1].length)
  marker.setEnd(node, range.startOffset)
  marker.deleteContents()

  const box = document.createElement('span')
  box.className = 'task'
  box.contentEditable = 'false'
  box.dataset.task = m[2] ? 'x' : ''
  const space = document.createTextNode(' ')
  marker.insertNode(box)
  box.after(space)

  const caret = document.createRange()
  caret.setStartAfter(space)
  caret.collapse(true)
  selection.removeAllRanges()
  selection.addRange(caret)
  return true
}

export function placeCaretAtEnd(el: HTMLElement) {
  el.focus()
  const range = document.createRange()
  range.selectNodeContents(el)
  range.collapse(false)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}
