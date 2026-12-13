const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { mkdtemp, rm } = require('node:fs/promises')
const { createServer } = require('node:net')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const test = require('node:test')
const Database = require('better-sqlite3')

test('column groups preserve notes across moves, accounts, restart, and backups', { timeout: 45000 }, async (t) => {
  const temporaryRoot = resolve(tmpdir())
  const temporaryDir = await mkdtemp(join(temporaryRoot, 'notes-groups-'))
  const databasePath = join(temporaryDir, 'notes.db')
  const backendDir = resolve(__dirname, '..')
  const jwtSecret = randomUUID()
  let child
  let closed
  let base
  const stop = async () => {
    if (!child) return
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
    child = undefined
  }
  t.after(async () => {
    await stop()
    assert.equal(dirname(resolve(temporaryDir)), temporaryRoot)
    await rm(temporaryDir, { recursive: true, force: true, maxRetries: 3 })
  })

  const legacy = new Database(databasePath)
  try {
    legacy.exec(`
      CREATE TABLE notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT 'yellow',
        is_pinned INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO notes (content) VALUES ('existing note before groups');
    `)
  } finally {
    legacy.close()
  }

  const start = async () => {
    const listener = createServer()
    listener.listen(0, '127.0.0.1')
    await once(listener, 'listening')
    const { port } = listener.address()
    await new Promise((done, reject) => listener.close((error) => error ? reject(error) : done()))
    assert.notEqual(port, 3000)
    base = `http://127.0.0.1:${port}`
    let output = ''
    let spawnError
    child = spawn(process.execPath, [join(backendDir, 'dist', 'index.js')], {
      cwd: backendDir,
      windowsHide: true,
      env: {
        ...process.env,
        INITIAL_ADMIN_USERNAME: '',
        INITIAL_ADMIN_PASSWORD: '',
        ALLOW_REGISTER: 'true',
        PORT: String(port),
        DB_PATH: databasePath,
        STATIC_DIR: join(temporaryDir, 'static'),
        JWT_SECRET: jwtSecret,
      },
    })
    closed = new Promise((done) => child.once('close', done))
    child.on('error', (error) => { spawnError = error })
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => { output = (output + chunk).slice(-8000) })
    }
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Test server exited: ${output}`)
      try {
        if ((await fetch(`${base}/api/config`, { signal: AbortSignal.timeout(500) })).ok) return
      } catch {}
      await delay(25)
    }
    assert.fail(`Build the backend before running this test. Server output: ${output}`)
  }
  const request = async (token, method, path, body, status = 200) => {
    const response = await fetch(`${base}${path}`, {
      method,
      signal: AbortSignal.timeout(5000),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    assert.equal(response.status, status, `${method} ${path}: ${response.status} ${text}`)
    return text ? JSON.parse(text) : undefined
  }
  const importBackup = async (token, backup, status = 200) => {
    const response = await fetch(`${base}/api/data/import`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
      body: Buffer.from(JSON.stringify(backup)),
    })
    const text = await response.text()
    assert.equal(response.status, status, `Import: ${response.status} ${text}`)
  }
  const snapshot = async (token) => {
    const { exportedAt, ...data } = await request(token, 'GET', '/api/data/export')
    return data
  }

  await start()
  await request(undefined, 'GET', '/api/groups', undefined, 401)
  const password = randomUUID()
  const first = await request(undefined, 'POST', '/api/auth/register', { username: 'groups-first', password }, 201)
  const second = await request(undefined, 'POST', '/api/auth/register', { username: 'groups-second', password }, 201)
  const firstToken = first.token
  const secondToken = second.token
  const secondUser = await request(secondToken, 'GET', '/api/me')
  const createGroup = (token, column_id, name) => request(token, 'POST', '/api/groups', { column_id, name }, 201)
  const createNote = (token, body) => request(token, 'POST', '/api/notes', body, 201)
  const patchNote = (token, id, body) => request(token, 'PATCH', `/api/notes/${id}`, body)
  const readNote = async (token, id, archived = false) =>
    (await request(token, 'GET', `/api/notes${archived ? '?archived=1' : ''}`)).find((note) => note.id === id)
  let group
  let note

  await t.test('upgrading an old database preserves ungrouped notes and validates group ownership', async () => {
    const oldNotes = await request(firstToken, 'GET', '/api/notes')
    assert.equal(oldNotes.length, 1)
    assert.equal(oldNotes[0].content, 'existing note before groups')
    assert.equal(oldNotes[0].group_id, null)
    assert.deepEqual(await request(firstToken, 'GET', '/api/groups'), [])
    assert.deepEqual(await request(secondToken, 'GET', '/api/notes'), [])
    group = await createGroup(firstToken, 'life', '  购物清单  ')
    assert.equal(group.name, '购物清单')
    note = await createNote(firstToken, { content: 'buy milk', status: 'life', group_id: group.id })
    assert.equal(note.group_id, group.id)
    assert.equal((await request(firstToken, 'PATCH', `/api/groups/${group.id}`, { name: '日常采购' })).name, '日常采购')
    await request(firstToken, 'POST', '/api/groups', { name: ' ', column_id: 'life' }, 400)
    await request(firstToken, 'POST', '/api/groups', { name: 'invalid', column_id: 'missing-column' }, 400)
    await request(firstToken, 'POST', '/api/groups', { name: 'invalid', column_id: 'done' }, 400)
    await request(firstToken, 'POST', '/api/notes', { status: 'todo', group_id: group.id }, 400)
    await request(secondToken, 'POST', '/api/notes', { status: 'life', group_id: group.id }, 400)
    const other = await createNote(secondToken, { content: 'private note', status: 'life' })
    await request(secondToken, 'PATCH', `/api/notes/${other.id}`, { group_id: group.id }, 400)
    await request(secondToken, 'PATCH', `/api/groups/${group.id}`, { name: 'forbidden' }, 404)
    await request(secondToken, 'DELETE', `/api/groups/${group.id}`, undefined, 404)
    assert.deepEqual(await request(secondToken, 'GET', '/api/groups'), [])
    assert.equal((await readNote(firstToken, note.id)).group_id, group.id)
  })

  await t.test('same-column edits retain a group and moving or undoing restores valid membership', async () => {
    assert.equal((await patchNote(firstToken, note.id, { status: 'life', content: 'buy milk and eggs' })).group_id, group.id)
    const workGroup = await createGroup(firstToken, 'todo', 'A任务')
    await request(firstToken, 'PATCH', `/api/notes/${note.id}`, { group_id: workGroup.id }, 400)
    const working = await patchNote(firstToken, note.id, { status: 'todo', group_id: workGroup.id })
    assert.equal(working.group_id, workGroup.id)
    assert.equal((await patchNote(firstToken, note.id, { status: 'life' })).group_id, null)
    const before = await patchNote(firstToken, note.id, { status: 'life', group_id: group.id, is_pinned: true, in_progress: true })
    const completed = await patchNote(firstToken, note.id, { status: 'done' })
    assert.equal(completed.group_id, null)
    assert.equal(typeof completed.completed_at, 'string')
    assert.equal(completed.is_pinned, false)
    assert.equal(completed.in_progress, false)
    const undo = await patchNote(firstToken, note.id, {
      status: before.status, group_id: before.group_id, is_pinned: before.is_pinned,
      in_progress: before.in_progress, completed_at: before.completed_at,
    })
    assert.equal(undo.group_id, group.id)
    assert.equal(undo.status, 'life')
    assert.equal(undo.completed_at, null)
    assert.equal(undo.is_pinned, true)
    assert.equal(undo.in_progress, true)
  })

  await t.test('groups and memberships survive a server restart without leaking to another account', async () => {
    const before = await snapshot(firstToken)
    const otherBefore = await snapshot(secondToken)
    await stop()
    await start()
    assert.deepEqual(await snapshot(firstToken), before)
    assert.deepEqual(await snapshot(secondToken), otherBefore)
    assert.equal((await readNote(firstToken, note.id)).group_id, group.id)
  })

  await t.test('deleting a group preserves both active and archived notes', async () => {
    const deletedGroup = await createGroup(firstToken, 'life', '待移除分类')
    const active = await createNote(firstToken, { content: 'keep active', status: 'life', group_id: deletedGroup.id })
    const archived = await createNote(firstToken, { content: 'keep archived', status: 'life', group_id: deletedGroup.id })
    await patchNote(firstToken, archived.id, { is_archived: true })
    await request(firstToken, 'DELETE', `/api/groups/${deletedGroup.id}`, undefined, 204)
    assert.equal((await readNote(firstToken, active.id)).content, 'keep active')
    assert.equal((await readNote(firstToken, active.id)).group_id, null)
    assert.equal((await readNote(firstToken, archived.id, true)).content, 'keep archived')
    assert.equal((await readNote(firstToken, archived.id, true)).group_id, null)
    assert.equal((await request(firstToken, 'GET', '/api/groups')).some((item) => item.id === deletedGroup.id), false)
    assert.equal((await readNote(firstToken, note.id)).group_id, group.id)
  })

  await t.test('removing or completing a column retains its notes and group relationships', async () => {
    const column = await request(firstToken, 'POST', '/api/columns', { name: '临时栏目' }, 201)
    const movedGroup = await createGroup(firstToken, column.id, 'B任务')
    const active = await createNote(firstToken, { content: 'move with column', status: column.id, group_id: movedGroup.id })
    const archived = await createNote(firstToken, { content: 'archive with column', status: column.id, group_id: movedGroup.id })
    await patchNote(firstToken, archived.id, { is_archived: true })
    await request(firstToken, 'PATCH', `/api/columns/${column.id}`, { color: 'green' })
    assert.equal((await readNote(firstToken, active.id)).group_id, movedGroup.id)
    assert.equal(typeof (await readNote(firstToken, active.id)).completed_at, 'string')
    await request(firstToken, 'PATCH', `/api/columns/${column.id}`, { color: 'blue' })
    assert.equal((await readNote(firstToken, active.id)).completed_at, null)
    const fallback = (await request(firstToken, 'GET', '/api/columns'))[0]
    await request(firstToken, 'DELETE', `/api/columns/${column.id}`, undefined, 204)
    assert.deepEqual((await request(firstToken, 'GET', '/api/groups')).find((item) => item.id === movedGroup.id), {
      ...movedGroup, column_id: fallback.id,
    })
    for (const saved of [await readNote(firstToken, active.id), await readNote(firstToken, archived.id, true)]) {
      assert.equal(saved.status, fallback.id)
      assert.equal(saved.group_id, movedGroup.id)
    }
  })

  await t.test('new backups round-trip groups, invalid references are atomic, and old backups remain usable', async () => {
    const backup = await request(firstToken, 'GET', '/api/data/export')
    const firstBefore = await snapshot(firstToken)
    assert.ok(backup.groups.some((item) => item.id === group.id))
    assert.ok(backup.notes.some((item) => item.group_id === group.id))
    await importBackup(secondToken, backup)
    assert.deepEqual(await snapshot(secondToken), firstBefore)
    const importedNote = (await request(secondToken, 'GET', '/api/notes')).find((item) => item.group_id === group.id)
    await request(secondToken, 'DELETE', `/api/groups/${group.id}`, undefined, 204)
    assert.equal((await readNote(secondToken, importedNote.id)).group_id, null)
    assert.deepEqual(await snapshot(firstToken), firstBefore)

    const invalid = [
      { ...backup, groups: [...backup.groups, backup.groups[0]] },
      { ...backup, groups: backup.groups.map((item, index) => index ? item : { ...item, column_id: 'missing' }) },
      { ...backup, notes: backup.notes.map((item, index) => index ? item : { ...item, group_id: 'missing' }) },
    ]
    for (const data of invalid) {
      await importBackup(firstToken, data, 400)
      assert.deepEqual(await snapshot(firstToken), firstBefore)
    }

    const database = new Database(databasePath)
    try {
      database.exec(`CREATE TRIGGER fail_group_restore BEFORE INSERT ON notes
        WHEN NEW.content = 'group-restore-failure'
        BEGIN SELECT RAISE(ABORT, 'test group restore failure'); END;`)
    } finally {
      database.close()
    }
    await importBackup(firstToken, {
      ...backup,
      groups: backup.groups.map((item) => ({ ...item, name: 'must roll back' })),
      notes: [{ ...backup.notes[0], content: 'group-restore-failure' }],
    }, 500)
    assert.deepEqual(await snapshot(firstToken), firstBefore)

    const { groups, ...oldBackup } = backup
    oldBackup.notes = backup.notes.map(({ group_id, ...item }) => item)
    await importBackup(secondToken, oldBackup)
    assert.deepEqual(await request(secondToken, 'GET', '/api/groups'), [])
    const restored = await request(secondToken, 'GET', '/api/data/export')
    assert.equal(restored.notes.length, backup.notes.length)
    assert.ok(restored.notes.every((item) => item.group_id === null))
    assert.deepEqual(await snapshot(firstToken), firstBefore)
  })

  await t.test('deleting an account removes its groups and notes while preserving another account', async () => {
    await createGroup(secondToken, 'life', 'private category')
    const firstBefore = await snapshot(firstToken)
    await request(firstToken, 'DELETE', `/api/users/${secondUser.id}`, undefined, 204)
    await request(secondToken, 'GET', '/api/groups', undefined, 401)
    assert.deepEqual(await snapshot(firstToken), firstBefore)
    const database = new Database(databasePath, { readonly: true })
    try {
      assert.equal(database.prepare('SELECT value FROM meta WHERE key = ?').get(`groups:${secondUser.id}`), undefined)
      assert.equal(database.prepare('SELECT COUNT(*) AS n FROM notes WHERE user_id = ?').get(secondUser.id).n, 0)
    } finally {
      database.close()
    }
  })
})
