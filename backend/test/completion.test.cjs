const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { mkdtemp, rm } = require('node:fs/promises')
const { createServer } = require('node:net')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const test = require('node:test')

const snapshot = (note) => ({
  status: note.status,
  is_pinned: note.is_pinned,
  in_progress: note.in_progress,
  is_archived: note.is_archived,
  tag: note.tag,
  completed_at: note.completed_at,
})

const timestamp = (value) => Date.parse(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`)

const assertRecentCompletion = (note, start) => {
  assert.equal(typeof note.completed_at, 'string')
  const completed = timestamp(note.completed_at)
  assert.ok(completed >= start - 1000 && completed <= Date.now() + 1000, note.completed_at)
  assert.equal(note.is_pinned, false)
  assert.equal(note.in_progress, false)
}

test('completion timestamps survive archival and undo', { timeout: 30000 }, async (t) => {
  const temporaryRoot = resolve(tmpdir())
  const temporaryDir = await mkdtemp(join(temporaryRoot, 'notes-completion-'))
  let child
  let closed
  t.after(async () => {
    if (child) {
      if (child.exitCode === null && child.signalCode === null) child.kill()
      await closed
    }
    assert.equal(dirname(resolve(temporaryDir)), temporaryRoot)
    await rm(temporaryDir, { recursive: true, force: true, maxRetries: 3 })
  })

  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise((done, reject) => listener.close((error) => error ? reject(error) : done()))
  assert.notEqual(port, 3000)

  const backendDir = resolve(__dirname, '..')
  const base = `http://127.0.0.1:${port}`
  let output = ''
  let spawnError
  child = spawn(process.execPath, [join(backendDir, 'dist', 'index.js')], {
    cwd: backendDir,
    windowsHide: true,
    env: {
      ...process.env,
      INITIAL_ADMIN_USERNAME: '',
      INITIAL_ADMIN_PASSWORD: '',
      PORT: String(port),
      DB_PATH: join(temporaryDir, 'notes.db'),
      STATIC_DIR: join(temporaryDir, 'static'),
      JWT_SECRET: 'completion-regression-test-secret',
      ALLOW_REGISTER: 'false',
    },
  })
  closed = new Promise((done) => child.once('close', done))
  child.on('error', (error) => { spawnError = error })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { output = (output + chunk).slice(-8000) })
  }

  const deadline = Date.now() + 10000
  let ready = false
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Test server exited: ${output}`)
    try {
      ready = (await fetch(`${base}/api/config`, { signal: AbortSignal.timeout(500) })).ok
      if (ready) break
    } catch {}
    await delay(50)
  }
  assert.ok(ready, `Build the backend before running this test. Server output: ${output}`)

  let token
  const request = async (method, path, body) => {
    const response = await fetch(`${base}${path}`, {
      method,
      signal: AbortSignal.timeout(3000),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${text}`)
    return text ? JSON.parse(text) : undefined
  }
  const registration = await request('POST', '/api/auth/register', { username: 'completion-test', password: 'temporary-password' })
  token = registration.token
  assert.equal(typeof token, 'string')

  const create = (status = 'done') => request('POST', '/api/notes', { content: 'Completion regression', status })
  const patch = (id, body) => request('PATCH', `/api/notes/${id}`, body)
  const historical = async (completedAt) => {
    const note = await create()
    const saved = await patch(note.id, { completed_at: completedAt })
    assert.equal(saved.completed_at, completedAt)
    return saved
  }
  const read = async (id) => (await request('GET', '/api/notes')).find((note) => note.id === id)

  await t.test('column archive and snapshot undo preserve exact historical timestamps', async () => {
    const before = [
      await historical('2020-01-01T03:04:05.678Z'),
      await historical('2020-01-02T04:05:06.789Z'),
    ]
    const { count } = await request('POST', '/api/columns/done/archive')
    assert.equal(count, before.length)
    assert.deepEqual(await request('GET', '/api/notes'), [])
    const archived = await request('GET', '/api/notes?archived=1')
    for (const note of before) {
      assert.equal(archived.find((item) => item.id === note.id).completed_at, note.completed_at)
      await patch(note.id, snapshot(note))
    }
    for (const note of before) assert.deepEqual(snapshot(await read(note.id)), snapshot(note))
    assert.deepEqual(await request('GET', '/api/notes?archived=1'), [])
  })

  await t.test('resubmitting the same completed status preserves its original timestamp', async () => {
    const before = await historical('2020-02-03T04:05:06.789Z')
    const updated = await patch(before.id, { status: before.status })
    assert.equal(updated.completed_at, before.completed_at)
    assert.equal((await read(before.id)).completed_at, before.completed_at)
  })

  await t.test('moving out of completion and undoing restores the old timestamp', async () => {
    const before = await historical('2020-03-04T05:06:07.890Z')
    const pending = await patch(before.id, { status: 'todo' })
    assert.equal(pending.completed_at, null)
    await patch(before.id, snapshot(before))
    assert.deepEqual(snapshot(await read(before.id)), snapshot(before))
  })

  await t.test('first move into completion sets the current time and clears progress and pinning', async () => {
    const pending = await create('todo')
    await patch(pending.id, { is_pinned: true, in_progress: true })
    const start = Date.now()
    const completed = await patch(pending.id, { status: 'done' })
    assertRecentCompletion(completed, start)
    assert.equal((await read(pending.id)).completed_at, completed.completed_at)
  })

  await t.test('a real move between distinct completed columns sets a new completion time', async () => {
    const column = await request('POST', '/api/columns', { name: 'Other completed' })
    await request('PATCH', `/api/columns/${column.id}`, { color: 'green' })
    const before = await historical('2020-04-05T06:07:08.901Z')
    const start = Date.now()
    assertRecentCompletion(await patch(before.id, { status: column.id }), start)
  })

  await t.test('noncompleted notes cannot retain an explicit completion timestamp', async () => {
    const pending = await create('todo')
    const completedAt = '2020-05-06T07:08:09.012Z'
    assert.equal((await patch(pending.id, { completed_at: completedAt })).completed_at, null)
    assert.equal((await patch(pending.id, { status: 'todo', completed_at: completedAt })).completed_at, null)
    const completed = await historical(completedAt)
    assert.equal((await patch(completed.id, { status: 'todo', completed_at: completedAt })).completed_at, null)
    assert.equal((await read(completed.id)).completed_at, null)
  })

  await t.test('invalid completion times are ignored while other fields still update', async () => {
    const before = await historical('2020-06-07T08:09:10.123Z')
    for (const invalid of ['not-a-date', '', 42]) {
      const content = `Invalid completion: ${JSON.stringify(invalid)}`
      const updated = await patch(before.id, { completed_at: invalid, content })
      assert.equal(updated.completed_at, before.completed_at)
      assert.equal(updated.content, content)
    }
    assert.equal((await read(before.id)).completed_at, before.completed_at)
  })
})
