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

test('creating notes persists start_at and scheduled_at and allows updating or clearing them', { timeout: 30000 }, async (t) => {
  const temporaryRoot = resolve(tmpdir())
  const temporaryDir = await mkdtemp(join(temporaryRoot, 'notes-schedule-'))
  const databasePath = join(temporaryDir, 'notes.db')
  const backendDir = resolve(__dirname, '..')
  const jwtSecret = randomUUID()
  let child
  let closed

  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) child.kill()
    if (closed) await closed
    assert.equal(dirname(resolve(temporaryDir)), temporaryRoot)
    await rm(temporaryDir, { recursive: true, force: true, maxRetries: 3 })
  })

  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise((done, reject) => listener.close((error) => error ? reject(error) : done()))
  assert.notEqual(port, 3000)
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
  let ready = false
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Test server exited: ${output}`)
    try {
      if ((await fetch(`${base}/api/config`, { signal: AbortSignal.timeout(500) })).ok) {
        ready = true
        break
      }
    } catch {}
    await delay(25)
  }
  assert.ok(ready, `Build the backend before running this test. Server output: ${output}`)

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

  const { token } = await request(null, 'POST', '/api/auth/register', { username: 'alice', password: 'password123' }, 201)

  const startAt = '2026-12-23T07:00:00.000Z'
  const endAt = '2026-12-23T09:30:00.000Z'
  const created = await request(token, 'POST', '/api/notes', {
    content: '带起止时间的任务',
    status: 'todo',
    priority: 'p0',
    start_at: startAt,
    scheduled_at: endAt,
  }, 201)

  assert.equal(created.start_at, startAt)
  assert.equal(created.scheduled_at, endAt)
  assert.equal(created.priority, 'p0')

  const list = await request(token, 'GET', '/api/notes')
  assert.equal(list.length, 1)
  assert.equal(list[0].start_at, startAt)
  assert.equal(list[0].scheduled_at, endAt)
  assert.equal(list[0].priority, 'p0')

  const onlyEnd = await request(token, 'POST', '/api/notes', {
    content: '只有结束时间',
    status: 'todo',
    scheduled_at: endAt,
  }, 201)
  assert.equal(onlyEnd.start_at, null)
  assert.equal(onlyEnd.scheduled_at, endAt)
  assert.equal(onlyEnd.priority, null)

  const cleared = await request(token, 'PATCH', `/api/notes/${created.id}`, {
    start_at: null,
    scheduled_at: null,
    priority: 'p1',
  })
  assert.equal(cleared.start_at, null)
  assert.equal(cleared.scheduled_at, null)
  assert.equal(cleared.priority, 'p1')

  // Batch delete only deletes notes owned by the requesting user
  const { token: bobToken } = await request(null, 'POST', '/api/auth/register', { username: 'bob', password: 'password123' }, 201)
  const bobNote = await request(bobToken, 'POST', '/api/notes', { content: 'bob private note', status: 'done' }, 201)
  const batchRes = await request(token, 'POST', '/api/notes/batch-delete', { ids: [created.id, onlyEnd.id, bobNote.id] })
  assert.equal(batchRes.deleted, 2)
  const aliceAfter = await request(token, 'GET', '/api/notes')
  assert.equal(aliceAfter.length, 0)
  const bobAfter = await request(bobToken, 'GET', '/api/notes')
  assert.equal(bobAfter.length, 1)
})
