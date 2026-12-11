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

const backendDir = resolve(__dirname, '..')

const serverFixture = async (t) => {
  const temporaryRoot = resolve(tmpdir())
  const temporaryDir = await mkdtemp(join(temporaryRoot, 'notes-bootstrap-'))
  const databasePath = join(temporaryDir, 'notes.db')
  let child
  let closed
  let output = ''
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

  const start = async (environment = {}, expectFailure = false) => {
    await stop()
    const listener = createServer()
    listener.listen(0, '127.0.0.1')
    await once(listener, 'listening')
    const { port } = listener.address()
    await new Promise((done, reject) => listener.close((error) => error ? reject(error) : done()))
    assert.notEqual(port, 3000)
    base = `http://127.0.0.1:${port}`
    output = ''
    let spawnError
    child = spawn(process.execPath, [join(backendDir, 'dist', 'index.js')], {
      cwd: backendDir,
      windowsHide: true,
      env: {
        ...process.env,
        INITIAL_ADMIN_USERNAME: '',
        INITIAL_ADMIN_PASSWORD: '',
        ALLOW_REGISTER: 'false',
        ...environment,
        PORT: String(port),
        DB_PATH: databasePath,
        STATIC_DIR: join(temporaryDir, 'static'),
        JWT_SECRET: randomUUID(),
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
      if (child.exitCode !== null || child.signalCode !== null) {
        await closed
        assert.ok(expectFailure, 'Test server unexpectedly exited')
        assert.notEqual(child.exitCode, 0)
        return output
      }
      try {
        if ((await fetch(`${base}/api/config`, { signal: AbortSignal.timeout(300) })).ok) {
          assert.equal(expectFailure, false, 'Invalid bootstrap configuration unexpectedly started a server')
          return
        }
      } catch (error) {
        if (error.code === 'ERR_ASSERTION') throw error
      }
      await delay(25)
    }
    assert.fail('Test server did not start or exit within 10 seconds')
  }

  const request = async (method, path, body, token) => {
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
    return { status: response.status, data: text ? JSON.parse(text) : undefined }
  }
  const login = (username, password) => request('POST', '/api/auth/login', { username, password })
  return { databasePath, start, stop, request, login }
}

test('initial administrator, password changes, and registration controls survive restart', { timeout: 30000 }, async (t) => {
  const server = await serverFixture(t)
  const initialPassword = randomUUID()
  const changedPassword = randomUUID()
  const userPassword = randomUUID()
  await server.start({ INITIAL_ADMIN_PASSWORD: initialPassword })

  assert.deepEqual(await server.request('GET', '/api/config'), { status: 200, data: { allowRegister: false } })
  assert.equal((await server.request('POST', '/api/auth/register', { username: 'blocked-user', password: userPassword })).status, 403)
  const initialLogin = await server.login('admin', initialPassword)
  assert.equal(initialLogin.status, 200)
  assert.equal(initialLogin.data.user.role, 'admin')
  let adminToken = initialLogin.data.token

  const created = await server.request('POST', '/api/users', { username: 'created-user', password: userPassword }, adminToken)
  assert.equal(created.status, 201)
  assert.equal(created.data.role, 'user')
  const userLogin = await server.login('created-user', userPassword)
  assert.equal(userLogin.status, 200)
  assert.equal((await server.request('PUT', '/api/admin/config', { allowRegister: true }, userLogin.data.token)).status, 403)
  assert.equal((await server.request('PUT', '/api/admin/config', { allowRegister: true }, adminToken)).status, 200)
  const registered = await server.request('POST', '/api/auth/register', { username: 'registered-user', password: userPassword })
  assert.equal(registered.status, 201)
  assert.equal(registered.data.user.role, 'user')

  await server.start({ INITIAL_ADMIN_USERNAME: 'replacement-admin', INITIAL_ADMIN_PASSWORD: randomUUID() })
  assert.deepEqual((await server.request('GET', '/api/config')).data, { allowRegister: true })
  const restartedLogin = await server.login('admin', initialPassword)
  assert.equal(restartedLogin.status, 200)
  adminToken = restartedLogin.data.token
  const users = await server.request('GET', '/api/users', undefined, adminToken)
  assert.equal(users.status, 200)
  assert.deepEqual(users.data.map((user) => user.username), ['admin', 'created-user', 'registered-user'])
  assert.equal((await server.request('POST', '/api/me/password', { currentPassword: initialPassword, password: changedPassword }, adminToken)).status, 200)
  assert.equal((await server.request('GET', '/api/me', undefined, adminToken)).status, 401)
  assert.equal((await server.login('admin', initialPassword)).status, 401)
  const changedLogin = await server.login('admin', changedPassword)
  assert.equal(changedLogin.status, 200)
  assert.equal((await server.request('PUT', '/api/admin/config', { allowRegister: false }, changedLogin.data.token)).status, 200)

  await server.start({ INITIAL_ADMIN_USERNAME: 'invalid username!', INITIAL_ADMIN_PASSWORD: 'x', ALLOW_REGISTER: 'true' })
  assert.deepEqual((await server.request('GET', '/api/config')).data, { allowRegister: false })
  assert.equal((await server.login('admin', initialPassword)).status, 401)
  assert.equal((await server.login('admin', changedPassword)).status, 200)
  assert.equal((await server.request('POST', '/api/auth/register', { username: 'still-blocked', password: userPassword })).status, 403)
})

test('a custom initial administrator adopts legacy data and stores only a password hash', { timeout: 15000 }, async (t) => {
  const server = await serverFixture(t)
  const legacyColumns = [{ id: 'legacy', name: '旧便签', color: 'blue' }]
  const legacyTags = [{ id: 'legacy-tag', name: '旧标签', color: 'pink' }]
  const fixture = new Database(server.databasePath)
  try {
    fixture.exec(`
      CREATE TABLE notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT 'yellow',
        is_pinned INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO notes (content) VALUES ('legacy content');
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)
    fixture.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('columns', JSON.stringify(legacyColumns))
    fixture.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('tags', JSON.stringify(legacyTags))
  } finally {
    fixture.close()
  }
  const password = randomUUID()
  await server.start({ INITIAL_ADMIN_USERNAME: 'owner', INITIAL_ADMIN_PASSWORD: password })
  const login = await server.login('owner', password)
  assert.equal(login.status, 200)
  assert.equal(login.data.user.role, 'admin')
  const token = login.data.token
  const notes = await server.request('GET', '/api/notes', undefined, token)
  assert.equal(notes.status, 200)
  assert.equal(notes.data.length, 1)
  assert.equal(notes.data[0].content, 'legacy content')
  assert.equal(notes.data[0].user_id, login.data.user.id)
  assert.deepEqual((await server.request('GET', '/api/columns', undefined, token)).data, legacyColumns)
  assert.deepEqual((await server.request('GET', '/api/tags', undefined, token)).data, legacyTags)
  await server.stop()
  const stored = new Database(server.databasePath, { readonly: true })
  try {
    const hash = stored.prepare('SELECT password_hash FROM users').get().password_hash
    assert.match(hash, /^[\da-f]{32}:[\da-f]{128}$/)
    assert.equal(hash.includes(password), false)
  } finally {
    stored.close()
  }
})

test('an empty bootstrap password preserves manual first registration', { timeout: 15000 }, async (t) => {
  const server = await serverFixture(t)
  await server.start({ INITIAL_ADMIN_USERNAME: 'invalid username!' })
  assert.deepEqual((await server.request('GET', '/api/config')).data, { allowRegister: true })
  const password = randomUUID()
  const registered = await server.request('POST', '/api/auth/register', { username: 'manual-owner', password })
  assert.equal(registered.status, 201)
  assert.equal(registered.data.user.role, 'admin')
  await server.start({ INITIAL_ADMIN_USERNAME: 'unused-owner', INITIAL_ADMIN_PASSWORD: randomUUID() })
  assert.equal((await server.login('manual-owner', password)).status, 200)
  assert.deepEqual((await server.request('GET', '/api/config')).data, { allowRegister: false })
})

test('invalid initial administrator configuration fails startup without exposing credentials', { timeout: 30000 }, async (t) => {
  const invalidConfigurations = [
    { INITIAL_ADMIN_USERNAME: `invalid ${randomUUID()}`, INITIAL_ADMIN_PASSWORD: randomUUID() },
    { INITIAL_ADMIN_USERNAME: 'admin', INITIAL_ADMIN_PASSWORD: randomUUID().slice(0, 5) },
    { INITIAL_ADMIN_USERNAME: 'admin', INITIAL_ADMIN_PASSWORD: randomUUID().repeat(4) },
  ]
  for (const environment of invalidConfigurations) {
    const server = await serverFixture(t)
    const output = await server.start(environment, true)
    assert.match(output, /初始管理员配置无效/)
    assert.equal(output.includes(environment.INITIAL_ADMIN_PASSWORD), false)
    if (environment.INITIAL_ADMIN_USERNAME !== 'admin') assert.equal(output.includes(environment.INITIAL_ADMIN_USERNAME), false)
    await server.stop()
    const stored = new Database(server.databasePath, { readonly: true })
    try {
      assert.equal(stored.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0)
    } finally {
      stored.close()
    }
  }
})
