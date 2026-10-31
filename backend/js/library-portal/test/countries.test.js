const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('./database-fixture');

test('Country CRUD and artist Location are validated, linked and audited atomically', { skip: !process.env.PORTAL_TEST_DB }, async (t) => {
  const fixture = await createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const meta = { changedBy: 'Country editor test', reason: 'Country edit regression' };
  const call = async (path, method = 'GET', detail, metadata = meta) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: JSON.stringify({ detail, ...metadata }) }) });
    return { status: response.status, data: await response.json() };
  };
  const titles = [{ locale: 2, title: 'Taiwan', fallback: true }, { locale: 32768, title: '臺灣', fallback: false }];
  const location = [{ relation: 0, countryCode: 'TW' }, { relation: 1, countryCode: 'TW' }];
  const snapshot = async () => {
    const values = {};
    for (const table of ['countries', 'country_titles', 'artist_countries', 'artists', 'artist_titles', 'change_log']) values[table] = (await fixture.pool.query(`SELECT to_jsonb(t) AS data FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
    return values;
  };
  try {
    await t.test('Creation validates code, individual language, unique locales and exactly one fallback', async () => {
      for (const code of ['tw', 'USA', '', 'T1']) assert.equal((await call('/countries', 'POST', { countryCode: code, titles })).status, 400);
      for (const invalid of [[], [{ locale: 1, title: 'Unknown', fallback: true }], [{ locale: 6, title: 'Combined', fallback: true }], [{ locale: 2, title: ' ', fallback: true }], titles.map((row) => ({ ...row, fallback: false })), titles.map((row) => ({ ...row, fallback: true })), [titles[0], { ...titles[0], fallback: false }]]) {
        assert.equal((await call('/countries', 'POST', { countryCode: 'TW', titles: invalid })).status, 400);
      }
      assert.equal((await call('/countries', 'POST', { countryCode: 'TW', titles }, {})).status, 400);
      assert.equal((await call('/summary')).data.countries, 0);
      assert.equal((await call('/countries', 'POST', { countryCode: 'TW', titles })).status, 201);
      assert.equal((await call('/countries', 'POST', { countryCode: 'TW', titles })).status, 409);
      assert.equal((await call('/countries/QQ')).status, 404);
    });
    await t.test('Lists, multilingual detail, search, filters, sorting, locate and options use country codes', async () => {
      assert.equal((await call('/countries?language=chinese')).data.rows[0].title, '臺灣');
      assert.equal((await call('/countries?search=' + encodeURIComponent('臺灣'))).data.total, 1);
      const params = new URLSearchParams({ filters: JSON.stringify([{ field: 'country_code', operator: 'is', value: 'TW' }]), sort: JSON.stringify([{ field: 'title', direction: 'desc' }]), page: '999' });
      assert.equal((await call('/countries?' + params)).data.page, 1);
      assert.equal((await call('/countries/locate/TW?pageSize=1')).data.page, 1);
      assert.equal((await call('/countries/options?language=chinese')).data[0].title, '臺灣');
      const detail = (await call('/countries/TW')).data;
      assert.equal(detail.id, 'TW'); assert.equal(detail.titles[0].locale, 'en');
      assert.equal((await call('/summary')).data.countries, 1);
    });
    await t.test('Artist edits add both relation types, deduplicate, preserve omission and clear explicitly', async () => {
      let artist = (await call('/artists/1')).data;
      await fixture.pool.query("UPDATE artists SET updated_at = '2000-01-01' WHERE artist_id = 1");
      assert.equal((await call('/artists/1', 'PATCH', { ...artist, countries: [...location, location[0]] })).status, 200);
      artist = (await call('/artists/1?language=chinese')).data;
      assert.equal(artist.countries.length, 2); assert.equal(artist.countries[0].title, '臺灣');
      assert.ok(!artist.updatedAt.startsWith('2000-01-01'));
      delete artist.countries;
      assert.equal((await call('/artists/1', 'PATCH', artist)).status, 200);
      assert.equal((await call('/artists/1')).data.countries.length, 2);
      assert.equal((await call('/artists/1', 'PATCH', { ...artist, countries: [{ relation: 2, countryCode: 'TW' }] })).status, 400);
      assert.equal((await call('/artists/1', 'PATCH', { ...artist, countries: [{ relation: 0, countryCode: 'QQ' }] })).status, 409);
      assert.equal((await call('/artists/1', 'PATCH', { ...artist, countries: [] })).status, 200);
      assert.deepEqual((await call('/artists/1')).data.countries, []);
      assert.equal((await call('/artists/1', 'PATCH', { ...artist, countries: location })).status, 200);
      const created = await call('/artists', 'POST', { titles: [{ locale: 2, title: 'Located Artist', fallback: true }], countries: location });
      assert.equal(created.status, 200, JSON.stringify(created.data));
      assert.equal(created.data.detail.countries.length, 2);
    });
    await t.test('Renaming country code transfers references and titles; duplicate and failed audit roll back', async () => {
      await call('/countries', 'POST', { countryCode: 'US', titles: [{ locale: 2, title: 'United States', fallback: true }] });
      const before = await snapshot();
      assert.equal((await call('/countries/TW', 'PATCH', { countryCode: 'US', titles })).status, 409);
      assert.deepEqual(await snapshot(), before);
      await fixture.pool.query("ALTER TABLE change_log ADD CONSTRAINT reject_country_editor CHECK (reason <> 'reject country edit')");
      assert.equal((await call('/countries/TW', 'PATCH', { countryCode: 'ZZ', titles }, { ...meta, reason: 'reject country edit' })).status, 500);
      assert.deepEqual(await snapshot(), before);
      await fixture.pool.query('ALTER TABLE change_log DROP CONSTRAINT reject_country_editor');
      const renamed = await call('/countries/TW', 'PATCH', { countryCode: 'ZZ', titles: titles.map((row) => ({ ...row, fallback: row.locale === 32768 })) });
      assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
      assert.equal((await call('/countries/TW')).status, 404);
      assert.equal((await call('/countries/ZZ')).data.titles.filter((row) => row.fallback).length, 1);
      assert.ok((await call('/artists/1')).data.countries.every((row) => row.countryCode === 'ZZ'));
      const logs = (await fixture.pool.query("SELECT * FROM change_log WHERE table_name IN ('countries','country_titles','artist_countries')")).rows;
      assert.ok(logs.length); assert.ok(logs.every((row) => row.changed_by === meta.changedBy && row.reason === meta.reason));
    });
  } finally {
    await new Promise((resolve) => server.close(resolve)); await database.close(); await fixture.dispose();
  }
});
