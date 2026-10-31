const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('./database-fixture');

test('Entry membership edits without confirmed mappings never require Python and remain atomic', { skip: !process.env.PORTAL_TEST_DB }, async () => {
  const fixture = await createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const python = process.env.LIBRARY_PORTAL_PYTHON;
  process.env.LIBRARY_PORTAL_PYTHON = 'portal-test-python-must-not-be-started';
  const edit = async (detail, reason = 'Entry membership regression') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/entries/4`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changedBy: 'Entry test', reason, detail }) });
    return { status: response.status, data: await response.json() };
  };
  const snapshot = async () => {
    const value = {};
    for (const table of ['entry_group', 'entry_group_entries', 'entry_group_issues', 'entry_mapping', 'change_log']) value[table] = (await fixture.pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
    return value;
  };
  try {
    for (const groupId of [1, 2]) {
      const result = await edit({ entryGroupMode: 'existing', entryGroupId: groupId });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      assert.equal(result.data.detail.entryGroupId, groupId);
    }
    for (const status of ['PENDING', 'REJECTED']) assert.equal((await edit({ entryGroupMode: 'existing', entryGroupId: 2, songId: 1, status })).status, 200);
    assert.ok((await fixture.pool.query("SELECT 1 FROM change_log WHERE table_name = 'entry_group_entries' AND changed_by = 'Entry test'")).rows.length);
    await fixture.pool.query("ALTER TABLE change_log ADD CONSTRAINT reject_entry_audit CHECK (reason <> 'reject Entry audit')");
    const before = await snapshot();
    assert.equal((await edit({ entryGroupMode: 'existing', entryGroupId: 1 }, 'reject Entry audit')).status, 500);
    assert.deepEqual(await snapshot(), before);
    await fixture.pool.query('ALTER TABLE change_log DROP CONSTRAINT reject_entry_audit');
    assert.equal((await edit({ entryGroupMode: 'existing', entryGroupId: 999999 })).status, 409);
    assert.equal((await edit({ entryGroupMode: 'existing', entryGroupId: 1, songId: 1, status: 'invalid' })).status, 409);
    assert.equal((await edit({ entryGroupMode: 'none' })).status, 200);
    assert.equal((await edit({ entryGroupMode: 'new' })).status, 200);
  } finally {
    if (python === undefined) delete process.env.LIBRARY_PORTAL_PYTHON; else process.env.LIBRARY_PORTAL_PYTHON = python;
    await new Promise((resolve) => server.close(resolve)); await database.close(); await fixture.dispose();
  }
});

test('Entry creates a confirmed mapping with automatically discovered Python and atomic audit', { skip: !process.env.PORTAL_TEST_DB || !process.env.PORTAL_TEST_AUTO_PYTHON }, async () => {
  const fixture = await createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const overrides = Object.fromEntries(['LIBRARY_PORTAL_PYTHON', 'LIBRARY_MANAGER_PYTHON'].map((key) => [key, process.env[key]]));
  for (const key of Object.keys(overrides)) delete process.env[key];
  const edit = async (reason) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/entries/4`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changedBy: 'Auto Python test', reason, detail: { entryGroupMode: 'existing', entryGroupId: 1, songId: 125, status: 'CONFIRMED' } }) });
    return { status: response.status, data: await response.json() };
  };
  const snapshot = async () => {
    const result = {};
    for (const table of Object.keys(require('../src/audit-tables.json'))) result[table] = (await fixture.pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
    result.change_log = (await fixture.pool.query('SELECT to_jsonb(t) AS row FROM change_log t ORDER BY to_jsonb(t)::text')).rows;
    return result;
  };
  try {
    await fixture.pool.query('UPDATE entries SET raw_json = $1 WHERE entry_id = 4', [JSON.stringify({ songs: [{ releaseDate: '2020-03-04', title: { en: 'Entry mapping source title' } }] })]);
    await fixture.pool.query("ALTER TABLE change_log ADD CONSTRAINT reject_auto_python_audit CHECK (reason <> 'reject auto Python audit')");
    const before = await snapshot();
    const failure = await edit('reject auto Python audit');
    assert.equal(failure.status, 500, JSON.stringify(failure.data));
    assert.match(failure.data.message, /reject_auto_python_audit/);
    assert.deepEqual(await snapshot(), before);
    await fixture.pool.query('ALTER TABLE change_log DROP CONSTRAINT reject_auto_python_audit');
    const success = await edit('Confirm newly created mapping');
    assert.equal(success.status, 200, JSON.stringify(success.data));
    assert.equal(success.data.detail.songId, 125);
    assert.equal((await fixture.pool.query('SELECT status FROM entry_mapping WHERE entry_id = 4 AND song_id = 125')).rows[0].status, 1);
    assert.equal(Number((await fixture.pool.query('SELECT group_id FROM entry_group_entries WHERE entry_id = 4')).rows[0].group_id), 1);
    assert.equal((await fixture.pool.query('SELECT release_date::text AS date FROM songs WHERE song_id = 125')).rows[0].date, '2020-03-04');
    const logs = (await fixture.pool.query("SELECT DISTINCT table_name FROM change_log WHERE changed_by = 'Auto Python test' AND reason = 'Confirm newly created mapping'")).rows.map((row) => row.table_name);
    for (const table of ['entry_mapping', 'entry_group_entries', 'songs']) assert.ok(logs.includes(table), table);
  } finally {
    for (const [key, value] of Object.entries(overrides)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await new Promise((resolve) => server.close(resolve)); await database.close(); await fixture.dispose();
  }
});
