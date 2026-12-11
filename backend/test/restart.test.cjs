const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const test = require('node:test')
const Database = require('better-sqlite3')

const backendDir = resolve(__dirname, '..')

const temporaryDatabase = async (t) => {
  const temporaryRoot = resolve(tmpdir())
  const temporaryDir = await mkdtemp(join(temporaryRoot, 'notes-restart-'))
  t.after(async () => {
    assert.equal(dirname(resolve(temporaryDir)), temporaryRoot)
    await rm(temporaryDir, { recursive: true, force: true, maxRetries: 3 })
  })
  const databasePath = join(temporaryDir, 'notes.db')
  const run = (source) => {
    const result = spawnSync(process.execPath, ['-e', `const db = require('./dist/db.js');\n${source}`], {
      cwd: backendDir,
      windowsHide: true,
      timeout: 10000,
      encoding: 'utf8',
      env: { ...process.env, INITIAL_ADMIN_USERNAME: '', INITIAL_ADMIN_PASSWORD: '', DB_PATH: databasePath },
    })
    if (result.error) throw result.error
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim() ? JSON.parse(result.stdout) : undefined
  }
  return { databasePath, run }
}

test('restart completion repairs stay within the owner of each completed column', async (t) => {
  const { run } = await temporaryDatabase(t)
  run(`
    const first = db.createUser('restart-first', 'unused-test-hash');
    const second = db.createUser('restart-second', 'unused-test-hash');
    db.saveColumns(first.id, [{ id: 'shared', name: 'Done', color: 'green' }]);
    db.saveColumns(second.id, [{ id: 'shared', name: 'Pending', color: 'blue' }]);
    const missing = db.createNote(first.id, { content: 'missing completion', status: 'shared' });
    db.updateNote(first.id, missing.id, { completed_at: null });
    const historical = db.createNote(first.id, { content: 'historical completion', status: 'shared' });
    db.updateNote(first.id, historical.id, { completed_at: '2020-01-02T03:04:05.678Z' });
    db.createNote(second.id, { content: 'still pending', status: 'shared', color: 'yellow' });
  `)
  for (let restart = 0; restart < 2; restart++) {
    const result = run('console.log(JSON.stringify({ first: db.listNotes(1), second: db.listNotes(2) }));')
    const missing = result.first.find((note) => note.content === 'missing completion')
    assert.equal(typeof missing.completed_at, 'string')
    assert.ok(!Number.isNaN(Date.parse(missing.completed_at)))
    assert.equal(result.first.find((note) => note.content === 'historical completion').completed_at, '2020-01-02T03:04:05.678Z')
    assert.equal(result.second[0].completed_at, null)
    assert.equal(result.second[0].color, 'yellow')
  }
})

test('first startup of an existing multiuser database preserves explicit yellow', async (t) => {
  const { databasePath, run } = await temporaryDatabase(t)
  run(`
    const user = db.createUser('existing-user', 'unused-test-hash');
    db.createNote(user.id, { content: 'explicit yellow', color: 'yellow' });
  `)
  const fixture = new Database(databasePath)
  try {
    fixture.prepare('DELETE FROM meta WHERE key = ?').run('migration:note-color-auto')
  } finally {
    fixture.close()
  }
  const notes = run('console.log(JSON.stringify(db.listNotes(1)));')
  assert.equal(notes[0].color, 'yellow')
})

test('legacy single-user yellow migrates once and future yellow survives restart', async (t) => {
  const { databasePath, run } = await temporaryDatabase(t)
  const fixture = new Database(databasePath)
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
      INSERT INTO notes (content, color) VALUES ('legacy yellow', 'yellow');
      INSERT INTO notes (content, color) VALUES ('legacy blue', 'blue');
    `)
  } finally {
    fixture.close()
  }
  const first = run(`
    const user = db.createUser('legacy-user', 'unused-test-hash');
    console.log(JSON.stringify(db.listNotes(user.id)));
    db.createNote(user.id, { content: 'new yellow', color: 'yellow' });
  `)
  assert.equal(first.find((note) => note.content === 'legacy yellow').color, 'auto')
  assert.equal(first.find((note) => note.content === 'legacy blue').color, 'blue')
  const restarted = run('console.log(JSON.stringify(db.listNotes(1)));')
  assert.equal(restarted.find((note) => note.content === 'legacy yellow').color, 'auto')
  assert.equal(restarted.find((note) => note.content === 'new yellow').color, 'yellow')
})
