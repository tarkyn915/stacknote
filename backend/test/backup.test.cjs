const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { mkdtemp, readdir, rm, writeFile } = require('node:fs/promises')
const { createServer } = require('node:net')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const test = require('node:test')
const Database = require('better-sqlite3')

test('account backups restore notes, columns, tags, and images without touching other accounts', { timeout: 30000 }, async (t) => {
  const temporaryRoot = resolve(tmpdir())
  const temporaryDir = await mkdtemp(join(temporaryRoot, 'notes-backup-'))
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
      JWT_SECRET: 'backup-regression-test-secret',
      ALLOW_REGISTER: 'true',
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

  assert.equal((await fetch(`${base}/api/data/export`)).status, 401)
  assert.equal((await fetch(`${base}/api/data/import`, { method: 'POST' })).status, 401)

  const register = async (username) => {
    const response = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'temporary-password' }),
    })
    if (response.status !== 201) throw new Error(`Registration failed: ${response.status} ${await response.text()}`)
    return (await response.json()).token
  }
  const firstToken = await register('backup-test')
  const secondToken = await register('other-user')
  const request = async (token, method, path, body) => {
    const response = await fetch(`${base}${path}`, {
      method,
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${text}`)
    return text ? JSON.parse(text) : undefined
  }
  const importBackup = (token, backup) => fetch(`${base}/api/data/import`, {
    method: 'POST',
    signal: AbortSignal.timeout(5000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
    body: Buffer.from(JSON.stringify(backup)),
  })
  const snapshot = async (token) => {
    const { exportedAt, ...data } = await request(token, 'GET', '/api/data/export')
    return data
  }
  const assertImage = async (token, url) => {
    const response = await fetch(`${base}${url}`, { headers: { Authorization: `Bearer ${token}` } })
    assert.equal(response.status, 200)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), image)
  }

  const firstUser = await request(firstToken, 'GET', '/api/me')
  const secondUser = await request(secondToken, 'GET', '/api/me')
  const column = await request(firstToken, 'POST', '/api/columns', { name: 'Backup destination' })
  const tag = await request(firstToken, 'POST', '/api/tags', { name: 'Backup tag', color: 'blue' })
  const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const uploadResponse = await fetch(`${base}/api/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${firstToken}`, 'Content-Type': 'image/png' },
    body: image,
  })
  if (uploadResponse.status !== 201) throw new Error(`Upload failed: ${uploadResponse.status} ${await uploadResponse.text()}`)
  const { url: imageUrl } = await uploadResponse.json()
  const externalImage = 'https://cdn.example/uploads/external.png'
  const externalApiImage = 'https://cdn.example/api/uploads/999/external.webp'
  const first = await request(firstToken, 'POST', '/api/notes', {
    content: `first note ![img](${imageUrl})\n![external](${externalImage})\n![external API](${externalApiImage})`,
    status: column.id,
    tag: tag.id,
  })
  await request(firstToken, 'PATCH', `/api/notes/${first.id}`, {
    is_pinned: true,
    in_progress: true,
    start_at: '2026-12-03T04:05:06.000Z',
    scheduled_at: '2026-12-10T09:08:07.000Z',
  })
  const second = await request(firstToken, 'POST', '/api/notes', { content: 'second note', status: 'todo' })
  const archived = await request(firstToken, 'POST', '/api/notes', { content: 'archived completed note', status: 'done' })
  await request(firstToken, 'PATCH', `/api/notes/${archived.id}`, {
    is_archived: true,
    start_at: '2026-11-30T00:00:00.000Z',
    scheduled_at: '2026-12-01T01:02:03.000Z',
    completed_at: '2026-12-02T02:03:04.000Z',
  })
  await request(firstToken, 'PUT', '/api/notes/order', { ids: [second.id, first.id, archived.id] })
  await request(secondToken, 'POST', '/api/notes', { content: 'private note from another account' })

  const backup = await request(firstToken, 'GET', '/api/data/export')
  assert.equal(backup.format, 'sticky-notes-backup')
  assert.equal(backup.notes.length, 3)
  assert.equal(backup.columns.some((item) => item.id === column.id), true)
  assert.equal(backup.tags.some((item) => item.id === tag.id), true)
  assert.equal(backup.images.length, 1)
  assert.equal(JSON.stringify(backup).includes('private note from another account'), false)
  assert.equal(JSON.stringify(backup).includes('password_hash'), false)
  assert.equal(JSON.stringify(backup).includes('api_token'), false)
  assert.equal(backup.notes[0].sort_order, 0)
  assert.equal(backup.notes[0].content, 'second note')
  assert.equal(backup.notes[2].is_archived, true)
  assert.equal(backup.notes[2].completed_at, '2026-12-02T02:03:04.000Z')

  await request(firstToken, 'POST', '/api/notes', { content: 'should be replaced', status: 'todo' })
  const importResponse = await importBackup(firstToken, backup)
  if (importResponse.status !== 200) throw new Error(`Import failed: ${importResponse.status} ${await importResponse.text()}`)
  assert.deepEqual(await importResponse.json(), { ok: true, notes: 3, images: 1 })

  const restored = await request(firstToken, 'GET', '/api/notes')
  assert.equal(restored.length, 2)
  assert.equal(restored.some((note) => note.content === 'should be replaced'), false)
  const restoredImageUrl = restored.find((note) => note.content.startsWith('first note')).content.match(/\]\((\/api\/uploads\/[^)]+)\)/)[1]
  assert.notEqual(restoredImageUrl, imageUrl)
  assert.ok(restoredImageUrl.startsWith(`/api/uploads/${firstUser.id}/`))
  await assertImage(firstToken, restoredImageUrl)
  assert.equal(restored.find((note) => note.content.startsWith('first note')).content.includes(externalImage), true)
  assert.equal(restored.find((note) => note.content.startsWith('first note')).content.includes(externalApiImage), true)
  const restoredArchive = await request(firstToken, 'GET', '/api/notes?archived=1')
  assert.equal(restoredArchive.length, 1)
  assert.equal(restoredArchive[0].completed_at, '2026-12-02T02:03:04.000Z')
  const roundTrip = await request(firstToken, 'GET', '/api/data/export')
  assert.deepEqual(roundTrip.columns, backup.columns)
  assert.deepEqual(roundTrip.tags, backup.tags)
  assert.deepEqual(roundTrip.notes.map((note) => ({
    ...note,
    content: note.content.replaceAll(restoredImageUrl, imageUrl),
  })), backup.notes)
  const otherNotes = await request(secondToken, 'GET', '/api/notes')
  assert.deepEqual(otherNotes.map((note) => note.content), ['private note from another account'])
  assert.equal((await request(firstToken, 'GET', '/api/me')).username, 'backup-test')

  const firstBeforeCrossAccountImport = await snapshot(firstToken)
  const forbiddenImage = await fetch(`${base}${restoredImageUrl}`, { headers: { Authorization: `Bearer ${secondToken}` } })
  assert.equal(forbiddenImage.status, 404)
  const crossAccountImport = await importBackup(secondToken, backup)
  assert.equal(crossAccountImport.status, 200)
  assert.deepEqual(await crossAccountImport.json(), { ok: true, notes: 3, images: 1 })
  const crossAccountNotes = await request(secondToken, 'GET', '/api/notes')
  const crossAccountImageUrl = crossAccountNotes.find((note) => note.content.startsWith('first note')).content.match(/\]\((\/api\/uploads\/[^)]+)\)/)[1]
  assert.ok(crossAccountImageUrl.startsWith(`/api/uploads/${secondUser.id}/`))
  assert.notEqual(crossAccountImageUrl, restoredImageUrl)
  await assertImage(secondToken, crossAccountImageUrl)
  assert.equal(crossAccountNotes.some((note) => note.content === 'private note from another account'), false)
  assert.deepEqual(await snapshot(firstToken), firstBeforeCrossAccountImport)
  assert.equal((await request(secondToken, 'GET', '/api/me')).username, 'other-user')

  const intactData = await snapshot(firstToken)
  const userImageDir = join(temporaryDir, 'uploads', String(firstUser.id))
  const intactFiles = (await readdir(userImageDir)).sort()
  const invalidBackups = [
    { ...backup, notes: [{ ...backup.notes[0], status: 'missing-column' }] },
    { ...backup, images: [] },
    { ...backup, images: [{ ...backup.images[0], source: '/api/uploads/1/../../secret.png' }] },
  ]
  for (const invalid of invalidBackups) {
    const invalidResponse = await importBackup(firstToken, invalid)
    assert.equal(invalidResponse.status, 400, await invalidResponse.text())
    assert.deepEqual(await snapshot(firstToken), intactData)
    assert.deepEqual((await readdir(userImageDir)).sort(), intactFiles)
    await assertImage(firstToken, restoredImageUrl)
  }

  const injectedDatabase = new Database(join(temporaryDir, 'notes.db'))
  try {
    injectedDatabase.exec(`
      CREATE TRIGGER fail_test_restore BEFORE INSERT ON notes
      WHEN NEW.content = 'restore-db-fail'
      BEGIN SELECT RAISE(ABORT, 'test database restore failure'); END;
    `)
  } finally {
    injectedDatabase.close()
  }
  const failingBackup = {
    ...backup,
    notes: [{ ...backup.notes[0], content: 'restore-db-fail' }],
    columns: backup.columns.map((item, index) => index === 0 ? { ...item, name: 'Must roll back' } : item),
    tags: backup.tags.map((item, index) => index === 0 ? { ...item, name: 'Must roll back' } : item),
  }
  const databaseFailure = await importBackup(firstToken, failingBackup)
  assert.equal(databaseFailure.status, 500, await databaseFailure.text())
  assert.deepEqual(await snapshot(firstToken), intactData)
  assert.deepEqual((await readdir(userImageDir)).sort(), intactFiles)
  await assertImage(firstToken, restoredImageUrl)
  await assertImage(secondToken, crossAccountImageUrl)

  const emptyBackup = { ...backup, notes: [], tags: [], images: [] }
  const emptyImport = await importBackup(secondToken, emptyBackup)
  assert.equal(emptyImport.status, 200)
  assert.deepEqual(await request(secondToken, 'GET', '/api/tags'), [])
  assert.deepEqual(await request(secondToken, 'GET', '/api/notes'), [])
  assert.deepEqual((await request(secondToken, 'GET', '/api/data/export')).images, [])
  assert.deepEqual(await snapshot(firstToken), intactData)

  await request(secondToken, 'POST', '/api/notes', { content: 'legacy status', status: 'removed-column' })
  const normalizedBackup = await request(secondToken, 'GET', '/api/data/export')
  assert.equal(normalizedBackup.notes[0].status, normalizedBackup.columns[0].id)
  assert.equal((await importBackup(secondToken, normalizedBackup)).status, 200)

  await t.test('legacy uploads belong to the original administrator and migrate on import', async () => {
    const legacyUrl = '/uploads/legacy-admin-only.png'
    await writeFile(join(temporaryDir, 'uploads', 'legacy-admin-only.png'), image)
    await request(firstToken, 'POST', '/api/notes', {
      content: `legacy administrator image ![img](${legacyUrl})`,
      status: 'todo',
    })
    await assertImage(firstToken, legacyUrl)
    const administratorBackup = await request(firstToken, 'GET', '/api/data/export')
    assert.equal(administratorBackup.images.find((item) => item.source === legacyUrl).data, image.toString('base64'))

    await request(secondToken, 'POST', '/api/notes', {
      content: `forged legacy reference ![img](${legacyUrl})`,
      status: 'todo',
    })
    const forbiddenLegacyImage = await fetch(`${base}${legacyUrl}`, { headers: { Authorization: `Bearer ${secondToken}` } })
    assert.equal(forbiddenLegacyImage.status, 404)
    const forbiddenLegacyExport = await fetch(`${base}/api/data/export`, { headers: { Authorization: `Bearer ${secondToken}` } })
    assert.equal(forbiddenLegacyExport.status, 409)
    assert.deepEqual(Object.keys(await forbiddenLegacyExport.json()), ['error'])

    const importedLegacy = await importBackup(secondToken, administratorBackup)
    assert.equal(importedLegacy.status, 200)
    const importedNotes = await request(secondToken, 'GET', '/api/notes')
    const importedLegacyContent = importedNotes.find((note) => note.content.startsWith('legacy administrator image')).content
    const importedLegacyUrl = importedLegacyContent.match(/\]\((\/api\/uploads\/[^)]+)\)/)[1]
    assert.ok(importedLegacyUrl.startsWith(`/api/uploads/${secondUser.id}/`))
    assert.equal(importedLegacyContent.includes(legacyUrl), false)
    await assertImage(secondToken, importedLegacyUrl)
    const importedLegacyBackup = await request(secondToken, 'GET', '/api/data/export')
    assert.equal(importedLegacyBackup.images.some((item) => item.source === importedLegacyUrl), true)
    assert.equal(importedLegacyBackup.images.some((item) => item.source === legacyUrl), false)
    await assertImage(firstToken, legacyUrl)
  })
})
