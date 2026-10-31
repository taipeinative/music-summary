const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('./database-fixture');
const { auditContext } = require('../src/audit');

test('Artist countries preserve relationships and audit through merges', { skip: !process.env.PORTAL_TEST_DB }, async (t) => {
  const fixture = await createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const meta = { changedBy: 'Country test', reason: 'Country merge regression' };
  const merge = async () => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/artists/1/merge`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...meta, targetArtistId: 2 })
    });
    return { status: response.status, data: await response.json() };
  };
  const snapshot = async () => {
    const result = {};
    for (const table of Object.keys(require('../src/audit-tables.json')).concat('change_log')) {
      result[table] = (await fixture.pool.query(`SELECT to_jsonb(t) AS data FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
    }
    return result;
  };
  try {
    await t.test('Format-only country codes, foreign keys, uniqueness and fallback constraints', async () => {
      await fixture.pool.query("INSERT INTO countries VALUES ('TW'), ('US'), ('ZZ')");
      await assert.rejects(fixture.pool.query("INSERT INTO countries VALUES ('tw')"), { code: '23514' });
      await assert.rejects(fixture.pool.query("INSERT INTO countries VALUES ('USA')"), { code: '23514' });
      await fixture.pool.query("INSERT INTO country_titles VALUES ('TW', true, 32768, 'taiwan', 'Taiwan')");
      await assert.rejects(fixture.pool.query("INSERT INTO country_titles VALUES ('TW', true, 2, 'taiwan', 'Taiwan')"), { code: '23505' });
      await assert.rejects(fixture.pool.query("INSERT INTO country_titles VALUES ('TW', false, 2, '', '   ')"), { code: '23514' });
      await assert.rejects(fixture.pool.query("INSERT INTO artist_countries VALUES (9999, 'TW', 0)"), { code: '23503' });
      await assert.rejects(fixture.pool.query("INSERT INTO artist_countries VALUES (1, 'QQ', 0)"), { code: '23503' });
      await assert.rejects(fixture.pool.query("INSERT INTO artist_countries VALUES (1, 'TW', 2)"), { code: '23514' });
      await fixture.pool.query("INSERT INTO artist_countries VALUES (1, 'TW', 0), (1, 'TW', 1), (1, 'US', 1), (2, 'TW', 1), (3, 'ZZ', 0)");
      await assert.rejects(fixture.pool.query("INSERT INTO artist_countries VALUES (1, 'TW', 0)"), { code: '23505' });
    });
    await t.test('Country edits touch the owner and audit the full composite primary key', async () => {
      await fixture.pool.query("UPDATE artists SET updated_at = '2000-01-01'");
      await auditContext.run(meta, () => database.transaction((client) => client.query("INSERT INTO artist_countries VALUES (2, 'US', 0)")));
      const touched = (await fixture.pool.query("SELECT artist_id FROM artists WHERE updated_at > '2001-01-01' ORDER BY artist_id")).rows;
      assert.deepEqual(touched, [{ artist_id: 2 }]);
      const logs = (await fixture.pool.query("SELECT row_pk FROM change_log WHERE table_name = 'artist_countries'")).rows;
      assert.deepEqual(logs, [{ row_pk: { artist_id: 2, relation: 0, country_code: 'US' } }]);
    });
    await t.test('A failed audit rolls back source deletion, country transfers and timestamps', async () => {
      await fixture.pool.query("ALTER TABLE change_log ADD CONSTRAINT reject_country_log CHECK (table_name <> 'artist_countries') NOT VALID");
      const before = await snapshot();
      const result = await merge();
      assert.equal(result.status, 500, JSON.stringify(result.data));
      assert.deepEqual(await snapshot(), before);
      await fixture.pool.query('ALTER TABLE change_log DROP CONSTRAINT reject_country_log');
    });
    await t.test('Merging unions countries by relation, removes duplicates and deletes only the source artist', async () => {
      const result = await merge();
      assert.equal(result.status, 200, JSON.stringify(result.data));
      assert.deepEqual(result.data.countries, { moved: 2, skipped: 1 });
      assert.deepEqual((await fixture.pool.query('SELECT * FROM artist_countries ORDER BY artist_id, relation, country_code')).rows, [
        { artist_id: 2, country_code: 'TW', relation: 0 },
        { artist_id: 2, country_code: 'US', relation: 0 },
        { artist_id: 2, country_code: 'TW', relation: 1 },
        { artist_id: 2, country_code: 'US', relation: 1 },
        { artist_id: 3, country_code: 'ZZ', relation: 0 }
      ]);
      assert.deepEqual((await fixture.pool.query('SELECT artist_id FROM artists ORDER BY artist_id')).rows, [{ artist_id: 2 }, { artist_id: 3 }]);
      const logs = (await fixture.pool.query("SELECT operation, row_pk FROM change_log WHERE table_name = 'artist_countries' AND row_pk->>'artist_id' = '1'")).rows;
      assert.equal(logs.length, 3);
      assert.ok(logs.every((row) => row.operation === 'DELETE' && row.row_pk.country_code && Number.isInteger(row.row_pk.relation)));
      await assert.rejects(fixture.pool.query("DELETE FROM countries WHERE country_code = 'TW'"), { code: '23503' });
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await database.close();
    await fixture.dispose();
  }
});
