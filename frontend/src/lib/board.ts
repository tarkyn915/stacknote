import { priorityRank, type Column, type Note, type NoteGroup } from '../types'

interface GroupView {
  group: NoteGroup
  notes: Note[]
  matchesName: boolean
}

export interface ColumnView {
  column: Column
  count: number
  groups: GroupView[]
  ungrouped: Note[]
  hasGroups: boolean
}

export function boardColumns(columns: Column[], groups: NoteGroup[], notes: Note[], query: string) {
  const views = new Map<string, ColumnView>()
  const byGroup = new Map<string, GroupView>()
  for (const column of columns) {
    views.set(column.id, { column, count: 0, groups: [], ungrouped: [], hasGroups: false })
  }
  for (const group of groups) {
    const view = views.get(group.column_id)
    if (!view || view.column.color === 'green') continue
    const entry = { group, notes: [], matchesName: group.name.toLowerCase().includes(query) }
    view.groups.push(entry)
    view.hasGroups = true
    byGroup.set(group.id, entry)
  }
  for (const note of notes) {
    const view = views.get(note.status) ?? views.get(columns[0]?.id)
    if (!view) continue
    const entry = note.group_id ? byGroup.get(note.group_id) : undefined
    const group = entry?.group.column_id === view.column.id ? entry : undefined
    if (query && !group?.matchesName && !note.content.toLowerCase().includes(query)) continue
    const target = group?.notes ?? view.ungrouped
    target.push(note)
    view.count++
  }
  for (const view of views.values()) {
    for (const entry of view.groups) {
      entry.notes.sort((a, b) => {
        if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1
        return a.is_pinned ? 0 : priorityRank(a.priority) - priorityRank(b.priority)
      })
    }
    if (query) {
      view.groups = view.groups.filter((entry) => entry.matchesName || entry.notes.length)
    }
  }
  return [...views.values()]
}
