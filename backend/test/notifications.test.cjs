const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { mkdtemp, rm } = require('node:fs/promises')
const http = require('node:http')
const { createServer } = require('node:net')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const test = require('node:test')

test('notification settings, subscriptions, test dispatch, and scheduled webhook reminders work end-to-end', { timeout: 30000 }, async (t) => {
  const temporaryRoot = resolve(tmpdir())
  const temporaryDir = await mkdtemp(join(temporaryRoot, 'notes-notify-'))
  const databasePath = join(temporaryDir, 'notes.db')
  const backendDir = resolve(__dirname, '..')
  const jwtSecret = randomUUID()
  let child
  let closed

  const received = []
  const webhookServer = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      try {
        received.push(JSON.parse(raw))
      } catch {
        received.push({ raw })
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"ok":true}')
    })
  })
  webhookServer.listen(0, '127.0.0.1')
  await once(webhookServer, 'listening')
  const webhookPort = webhookServer.address().port
  const webhookUrl = `http://127.0.0.1:${webhookPort}/hook`

  t.after(async () => {
    webhookServer.close()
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
      NOTIFY_INTERVAL_MS: '500',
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

  const initial = await request(token, 'GET', '/api/notifications/settings')
  assert.equal(initial.settings.notify_start, true)
  assert.equal(initial.settings.notify_end, true)
  assert.equal(initial.settings.lead_minutes, 0)
  assert.equal(initial.subscriptionCount, 0)
  assert.ok(typeof initial.vapidPublicKey === 'string' && initial.vapidPublicKey.length > 20)

  // Save push subscription and unsubscribe
  const subEndpoint = 'https://push.example.test/sub/1'
  const subbed = await request(token, 'POST', '/api/notifications/subscribe', {
    endpoint: subEndpoint,
    keys: { p256dh: 'test-p256dh-key', auth: 'test-auth-key' },
  }, 201)
  assert.equal(subbed.subscriptionCount, 1)

  const unsubbed = await request(token, 'POST', '/api/notifications/unsubscribe', { endpoint: subEndpoint })
  assert.equal(unsubbed.subscriptionCount, 0)

  // Reject invalid webhook URL
  await request(token, 'PUT', '/api/notifications/settings', {
    webhook_enabled: true,
    webhook_type: 'bark',
    webhook_url: 'ftp://invalid.example',
  }, 400)

  // Configure webhook with 5-minute lead time
  const updated = await request(token, 'PUT', '/api/notifications/settings', {
    notify_start: true,
    notify_end: true,
    lead_minutes: 5,
    webhook_enabled: true,
    webhook_type: 'bark',
    webhook_url: webhookUrl,
  })
  assert.equal(updated.settings.lead_minutes, 5)
  assert.equal(updated.settings.webhook_type, 'bark')

  // Test notification endpoint delivers Bark payload
  const testResult = await request(token, 'POST', '/api/notifications/test', { channel: 'webhook' })
  assert.equal(testResult.webhook.ok, true)
  assert.equal(received.length, 1)
  assert.equal(received[0].title, '便利贴测试通知')
  assert.equal(received[0].group, 'Stacknote')

  // Create a note whose start_at is 4 minutes from now (within 5-minute lead window)
  const soonStart = new Date(Date.now() + 4 * 60 * 1000).toISOString()
  await request(token, 'POST', '/api/notes', {
    content: '准备下午评审材料',
    status: 'todo',
    start_at: soonStart,
  }, 201)

  // Create a completed note in done column that should NOT notify
  await request(token, 'POST', '/api/notes', {
    content: '已完成的任务不应提醒',
    status: 'done',
    start_at: soonStart,
  }, 201)

  // Wait for scheduler tick
  const waitUntil = Date.now() + 4000
  while (received.length < 2 && Date.now() < waitUntil) {
    await delay(100)
  }
  assert.equal(received.length, 2)
  assert.equal(received[1].title, '任务将在 5 分钟后开始')
  assert.equal(received[1].body, '准备下午评审材料')

  // Wait another interval to confirm no duplicate sends and completed note was skipped
  await delay(1200)
  assert.equal(received.length, 2)

  // ServerChan bare SendKey normalization (Turbo & ServerChan 3) and payload format
  const scTurbo = await request(token, 'PUT', '/api/notifications/settings', {
    webhook_enabled: false,
    webhook_type: 'serverchan',
    webhook_url: 'SCT123456TestKey',
  })
  assert.equal(scTurbo.settings.webhook_url, 'https://sctapi.ftqq.com/SCT123456TestKey.send')

  const sc3 = await request(token, 'PUT', '/api/notifications/settings', {
    webhook_enabled: false,
    webhook_type: 'serverchan',
    webhook_url: 'sctp42tAbCdEf1234',
  })
  assert.equal(sc3.settings.webhook_url, 'https://42.push.ft07.com/send/sctp42tAbCdEf1234.send')

  const scMax = await request(token, 'PUT', '/api/notifications/settings', {
    webhook_enabled: false,
    webhook_type: 'serverchan',
    webhook_url: 'scx-12602-AbCdEf1234',
  })
  assert.equal(scMax.settings.webhook_url, 'https://12602.max.ft07.com/scx-12602-AbCdEf1234.send')

  const scMaxRepaired = await request(token, 'PUT', '/api/notifications/settings', {
    webhook_enabled: false,
    webhook_type: 'serverchan',
    webhook_url: 'https://sctapi.ftqq.com/scx-12602-AbCdEf1234.send',
  })
  assert.equal(scMaxRepaired.settings.webhook_url, 'https://12602.max.ft07.com/scx-12602-AbCdEf1234.send')

  await request(token, 'PUT', '/api/notifications/settings', {
    webhook_enabled: true,
    webhook_type: 'serverchan',
    webhook_url: webhookUrl,
  })
  const scTest = await request(token, 'POST', '/api/notifications/test', { channel: 'webhook' })
  assert.equal(scTest.webhook.ok, true)
  assert.equal(received.length, 3)
  assert.equal(received[2].title, '便利贴测试通知')
  assert.equal(received[2].desp, '通知通道工作正常，任务到点后会像这样提醒你。')
})
