import { priorityRank, type Note } from '../types'
import { parseTime } from './time'

export interface NoteDay {
  key: string
  date: Date
  notes: Note[]
}

export function groupNotesByDay(notes: Note[], completed: boolean, today = new Date()) {
  const groups = new Map<string, NoteDay>()
  const dated = notes.map((note) => {
    const times = completed
      ? [note.completed_at, note.updated_at, note.created_at]
      : [note.scheduled_at, note.start_at, note.created_at]
    const date = times.filter((time): time is string => !!time).map(parseTime).find((date) => !Number.isNaN(date.getTime())) ?? today
    return { note, date }
  })
  if (completed) dated.sort((a, b) => b.date.getTime() - a.date.getTime() || b.note.id - a.note.id)
  for (const { note, date } of dated) {
    const key = date.toDateString()
    const group = groups.get(key)
    if (group) group.notes.push(note)
    else groups.set(key, { key, date: new Date(date.getFullYear(), date.getMonth(), date.getDate()), notes: [note] })
  }
  const result = [...groups.values()].sort((a, b) => b.date.getTime() - a.date.getTime())
  if (!completed) {
    for (const group of result) {
      group.notes.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority))
    }
  }
  return result
}
