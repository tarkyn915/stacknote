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

const { computeEndOfLocalDayUtc, computeNextFireAt } = require('../dist/recurring.js')

test('computeNextFireAt handles intervals, quiet hours, weekdays, pause-today, and fixed times in Asia/Shanghai', () => {
  const baseRule = {
    enabled: true,
    mode: 'interval',
    interval_minutes: 60,
    fixed_times: [],
    active_start: '09:00',
    active_end: '18:30',
    quiet_start: '12:00',
    quiet_end: '13:30',
    weekdays: [1, 2, 3, 4, 5],
    timezone: 'Asia/Shanghai',
    paused_until: null,
  }

  // Monday 2026-12-28 08:20 +08:00 -> fires right at 09:00 +08:00
  assert.equal(
    computeNextFireAt(baseRule, new Date('2026-12-28T08:20:00+08:00')),
    new Date('2026-12-28T09:00:00+08:00').toISOString(),
  )

  // Monday 11:30 +08:00 + 60m = 12:30 (inside quiet 12:00-13:30) -> jumps to 13:30 +08:00
  assert.equal(
    computeNextFireAt(baseRule, new Date('2026-12-28T11:30:00+08:00')),
    new Date('2026-12-28T13:30:00+08:00').toISOString(),
  )

  // Friday 2027-01-01 18:00 +08:00 + 60m = 19:00 (after 18:30) -> skips weekend to Monday 2027-01-04 09:00 +08:00
  assert.equal(
    computeNextFireAt(baseRule, new Date('2027-01-01T18:00:00+08:00')),
    new Date('2027-01-04T09:00:00+08:00').toISOString(),
  )

  // Pause today on Monday 14:00 +08:00 -> Tuesday 09:00 +08:00
  const pausedUntil = computeEndOfLocalDayUtc('Asia/Shanghai', new Date('2026-12-28T14:00:00+08:00'))
  assert.equal(pausedUntil, new Date('2026-12-29T00:00:00+08:00').toISOString())
  assert.equal(
    computeNextFireAt({ ...baseRule, paused_until: pausedUntil }, new Date('2026-12-28T14:00:00+08:00')),
    new Date('2026-12-29T09:00:00+08:00').toISOString(),
  )

  // Fixed times mode: Monday 10:05 +08:00 with [10:00, 15:00] -> Monday 15:00 +08:00
  assert.equal(
    computeNextFireAt({
      ...baseRule,
      mode: 'fixed_times',
      fixed_times: ['10:00', '15:00'],
    }, new Date('2026-12-28T10:05:00+08:00')),
    new Date('2026-12-28T15:00:00+08:00').toISOString(),
  )

  // Disabled returns null
  assert.equal(computeNextFireAt({ ...baseRule, enabled: false }, new Date('2026-12-28T10:00:00+08:00')), null)
})

test('recurring reminders API, ServerChan dispatch, snooze, pause-today, and backup restore work end-to-end', { timeout: 30000 }, async (t) => {
  const temporaryRoot = resolve(tmpdir())
  const temporaryDir = await mkdtemp(join(temporaryRoot, 'notes-recurring-'))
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
      res.end('{"code":0,"message":"ok"}')
    })
  })
  webhookServer.listen(0, '127.0.0.1')
  await once(webhookServer, 'listening')
  const webhookUrl = `http://127.0.0.1:${webhookServer.address().port}/hook`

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

  const { token } = await request(null, 'POST', '/api/auth/register', { username: 'bob', password: 'password123' }, 201)

  // Configure ServerChan webhook
  await request(token, 'PUT', '/api/notifications/settings', {
    webhook_enabled: true,
    webhook_type: 'serverchan',
    webhook_url: webhookUrl,
  })

  // Reject invalid interval active window
  await request(token, 'POST', '/api/reminders', {
    title: '无效时段',
    mode: 'interval',
    active_start: '18:00',
    active_end: '09:00',
  }, 400)

  // Create due recurring reminder (channel: all) that should trigger on next scheduler tick
  const dueSoon = new Date(Date.now() - 1000).toISOString()
  const water = await request(token, 'POST', '/api/reminders', {
    icon: '💧',
    title: '喝水提醒',
    message: '该喝一杯温水啦',
    mode: 'interval',
    interval_minutes: 60,
    active_start: '00:00',
    active_end: '23:59',
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    timezone: 'Asia/Shanghai',
    channel: 'all',
    pin_to_board: true,
    next_fire_at: dueSoon,
  }, 201)

  // Create due recurring reminder with channel: browser (should NOT trigger ServerChan webhook)
  const browserOnly = await request(token, 'POST', '/api/reminders', {
    icon: '👀',
    title: '远眺护眼',
    message: '看远处 20 秒',
    mode: 'interval',
    interval_minutes: 30,
    active_start: '00:00',
    active_end: '23:59',
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    timezone: 'Asia/Shanghai',
    channel: 'browser',
    next_fire_at: dueSoon,
  }, 201)

  // Wait for scheduler tick
  const waitUntil = Date.now() + 4000
  while (received.length < 1 && Date.now() < waitUntil) {
    await delay(100)
  }
  assert.equal(received.length, 1)
  assert.equal(received[0].title, '💧 喝水提醒')
  assert.equal(received[0].desp, '该喝一杯温水啦')

  // Confirm no duplicate fire and browser-only did not send webhook
  await delay(1200)
  assert.equal(received.length, 1)

  const afterList = await request(token, 'GET', '/api/reminders')
  const updatedWater = afterList.find((r) => r.id === water.id)
  assert.ok(updatedWater)
  assert.equal(updatedWater.last_fired_at, dueSoon)
  assert.ok(Date.parse(updatedWater.next_fire_at) > Date.now())

  // Test endpoint delivers ServerChan test message
  const testRes = await request(token, 'POST', `/api/reminders/${water.id}/test`, {})
  assert.equal(testRes.webhook.ok, true)
  assert.equal(received.length, 2)
  assert.equal(received[1].title, '💧 喝水提醒（测试）')

  // Snooze +15m
  const snoozed = await request(token, 'POST', `/api/reminders/${water.id}/snooze`, { minutes: 15 })
  const snoozeDiffMin = (Date.parse(snoozed.next_fire_at) - Date.now()) / 60_000
  assert.ok(snoozeDiffMin > 13 && snoozeDiffMin <= 15.5, `unexpected snooze diff: ${snoozeDiffMin}`)

  // Pause today and resume
  const paused = await request(token, 'POST', `/api/reminders/${water.id}/pause-today`, { paused: true })
  assert.ok(paused.paused_until)
  assert.ok(Date.parse(paused.next_fire_at) >= Date.parse(paused.paused_until))
  const resumed = await request(token, 'POST', `/api/reminders/${water.id}/pause-today`, { paused: false })
  assert.equal(resumed.paused_until, null)

  // Backup export & restore preserves recurring reminders
  const exported = await request(token, 'GET', '/api/data/export')
  assert.equal(exported.reminders.length, 2)

  await request(token, 'DELETE', `/api/reminders/${browserOnly.id}`, undefined, 204)
  assert.equal((await request(token, 'GET', '/api/reminders')).length, 1)

  const importRes = await fetch(`${base}/api/data/import`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/octet-stream',
    },
    body: Buffer.from(JSON.stringify(exported), 'utf8'),
  })
  assert.equal(importRes.status, 200)
  const restored = await request(token, 'GET', '/api/reminders')
  assert.equal(restored.length, 2)
  assert.ok(restored.some((r) => r.title === '喝水提醒' && r.pin_to_board === true))
  assert.ok(restored.some((r) => r.title === '远眺护眼' && r.channel === 'browser'))
})
