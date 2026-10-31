const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('./database-fixture');

test('Artist country lookup, filters, sorting and Gallery groups share From-first Location semantics', { skip: !process.env.PORTAL_TEST_DB }, async (t) => {
  const fixture = await createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const get = async (path, params = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/${path}?${new URLSearchParams(params)}`);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  };
  const filter = (field, value, operator = 'is') => JSON.stringify([{ field, operator, value }]);
  const sort = (field, direction = 'asc') => JSON.stringify([{ field, direction }]);
  const ids = (rows) => rows.map((row) => row.id);
  const gallery = (groupBy, extra = {}) => get('gallery', { mode: 'artists', groupBy, ...extra });
  try {
    await fixture.pool.query(`INSERT INTO countries VALUES ('US'),('TW'),('JP');
      INSERT INTO country_titles(country_code,locale,title,normalized_title,fallback) VALUES
        ('JP',2,'Zulu Japan','zulu japan',true),('TW',2,'Alpha Taiwan','alpha taiwan',true),('US',2,'United States','united states',true),('TW',32768,'臺灣','臺灣',false);
      INSERT INTO artist_countries(artist_id,country_code,relation) VALUES (1,'US',0),(1,'TW',1),(1,'JP',1),(2,'JP',0)`);
    await t.test('Country search matches codes and every title, orders by code and treats wildcard text literally', async () => {
      assert.deepEqual((await get('countries/options')).map((row) => row.country_code), ['JP', 'TW', 'US']);
      for (const search of ['tw', 'Taiwan', '臺灣']) assert.deepEqual((await get('countries/options', { search })).map((row) => row.country_code), ['TW']);
      assert.equal((await get('countries/options', { search: '臺灣', language: 'chinese' }))[0].title, '臺灣');
      assert.deepEqual(await get('countries/options', { search: "%' OR 1=1 --" }), []);
    });
    await t.test('Artist filters use all From values before Based in and array negatives exclude any matching country', async () => {
      const rows = (await get('artists')).rows;
      assert.deepEqual(rows.find((row) => row.id === 1).location, ['JP', 'TW']);
      assert.deepEqual(rows.find((row) => row.id === 2).location, ['JP']);
      assert.deepEqual(rows.find((row) => row.id === 3).location, []);
      for (const [field, value, expected] of [['based_in', 'US', [1]], ['country_from', 'JP', [1]], ['location', 'JP', [1, 2]], ['location', 'US', []]]) {
        assert.deepEqual(ids((await get('artists', { filters: filter(field, value) })).rows), expected);
      }
      assert.deepEqual(ids((await get('artists', { filters: filter('location', 'JP', 'isNot') })).rows), [3]);
      assert.deepEqual(ids((await get('artists', { filters: filter('location', 't', 'contains') })).rows), [1]);
      assert.deepEqual(ids((await get('artists', { filters: filter('location', '^tw$', 'matches') })).rows), [1]);
    });
    await t.test('Country sorts order each multi-value set first and keep missing locations last', async () => {
      for (const field of ['based_in', 'location']) {
        assert.deepEqual(ids((await get('artists', { sort: sort(field) })).rows), [2, 1, 3]);
        assert.deepEqual(ids((await get('artists', { sort: sort(field, 'desc') })).rows), [1, 2, 3]);
      }
      assert.deepEqual(ids((await get('artists', { sort: sort('country_from') })).rows), [1, 2, 3]);
    });
    await t.test('Groups use country code order, localized labels, multiple memberships and an Unknown group', async () => {
      for (const [groupBy, expected] of [['based_in', [['JP', [2]], ['US', [1]], ['unknown', [3]]]], ['country_from', [['JP', [1]], ['TW', [1]], ['unknown', [3, 2]]]], ['location', [['JP', [1, 2]], ['TW', [1]], ['unknown', [3]]]]]) {
        const result = await gallery(groupBy);
        assert.deepEqual(result.groups.map((g) => [g.key, ids(g.rows)]), expected);
        assert.equal(result.groups.at(-1).label, 'Unknown');
        if (groupBy !== 'based_in') assert.equal(result.groups.find((g) => g.key === 'TW').label, 'TW · Alpha Taiwan');
      }
      assert.equal((await gallery('location', { language: 'chinese' })).groups.find((g) => g.key === 'TW').label, 'TW · 臺灣');
      const filtered = await gallery('location', { filters: filter('based_in', 'US') });
      assert.deepEqual(filtered.groups.map((g) => [g.key, g.total]), [['JP', 1], ['TW', 1]]);
      assert.deepEqual((await gallery('location', { filters: filter('location', 'US') })).groups, []);
      assert.deepEqual(ids((await gallery('location', { sort: sort('location') })).groups[0].rows), [2, 1]);
      assert.deepEqual(ids((await gallery('location', { sort: sort('location', 'desc') })).groups[0].rows), [1, 2]);
    });
    await t.test('Filtering and sorting precede per-group pagination and apply to subsequent pages', async () => {
      const added = (await fixture.pool.query('INSERT INTO artists(artist_tag) SELECT 0 FROM generate_series(1,25) RETURNING artist_id')).rows.map((row) => row.artist_id);
      for (const id of added) {
        await fixture.pool.query('INSERT INTO artist_titles(artist_id,locale,title,normalized_title,fallback) VALUES ($1,2,$2,$2,true)', [id, `Extra ${id}`]);
        await fixture.pool.query("INSERT INTO artist_countries VALUES ($1,'JP',0)", [id]);
      }
      const params = { filters: filter('based_in', 'JP'), sort: sort('id', 'desc') };
      const first = (await gallery('location', params)).groups[0];
      const second = (await gallery('location', { ...params, group: 'JP', page: 2 })).groups[0];
      assert.equal(first.total, 26); assert.equal(first.rows.length, 24); assert.equal(second.rows.length, 2);
      assert.deepEqual([...ids(first.rows), ...ids(second.rows)], [...added].reverse().concat(2));
      assert.equal((await gallery('location', { ...params, group: 'JP', page: 99 })).groups[0].page, 1);
    });
    await t.test('Country detail artists split relations, follow display language and page independently without writes', async () => {
      await fixture.pool.query("UPDATE artists SET artwork = '/favicon.svg' WHERE artist_id = 1");
      const logs = (await fixture.pool.query('SELECT count(*)::int AS n FROM change_log')).rows[0].n;
      const from = await get('countries/TW/artists', { relation: 1, language: 'chinese' });
      assert.deepEqual(from.rows, [{ artist_id: 1, title: '繁體藝人', artwork: '/favicon.svg' }]);
      assert.equal(from.total, 1); assert.equal(from.nextCursor, null);
      assert.deepEqual((await get('countries/TW/artists', { relation: 0 })).rows, []);
      await fixture.pool.query("INSERT INTO artist_countries SELECT artist_id,'TW',0 FROM artists WHERE artist_id > 3; INSERT INTO artist_countries VALUES(1,'TW',0)");
      const first = await get('countries/TW/artists', { relation: 0 });
      assert.equal(first.rows.length, 25); assert.equal(first.total, 26); assert.equal(first.pageSize, 25);
      assert.equal(first.rows[0].artist_id, 1); assert.equal(first.rows[0].title, 'A');
      const second = await get('countries/TW/artists', { relation: 0, after: first.nextCursor });
      assert.equal(second.rows.length, 1); assert.equal(second.nextCursor, null);
      const expected = (await fixture.pool.query("SELECT artist_id FROM artist_countries WHERE country_code = 'TW' AND relation = 0 ORDER BY artist_id")).rows.map((row) => row.artist_id);
      assert.deepEqual([...first.rows, ...second.rows].map((row) => row.artist_id), expected);
      // Deleting a preceding relationship must not shift the next batch past an artist.
      await fixture.pool.query("DELETE FROM artist_countries WHERE country_code = 'TW' AND relation = 0 AND artist_id = 1");
      assert.deepEqual((await get('countries/TW/artists', { relation: 0, after: first.nextCursor })).rows, second.rows);
      const exactPage = await get('countries/TW/artists', { relation: 0 });
      assert.equal(exactPage.rows.length, 25); assert.equal(exactPage.nextCursor, null);
      assert.equal((await get('countries/TW/artists', { relation: 1 })).total, 1);
      assert.deepEqual((await get('countries/TW/artists', { relation: 0, after: 999999 })).rows, []);
      assert.deepEqual((await get('countries/TW/artists', { relation: 0, after: Number.MAX_SAFE_INTEGER })).rows, []);
      assert.equal((await fixture.pool.query('SELECT count(*)::int AS n FROM change_log')).rows[0].n, logs);
    });
    await t.test('Country artist lists reject invalid relations and cursors and return 404 for missing countries', async () => {
      for (const [path, status] of [['TW/artists', 400], ['TW/artists?relation=2', 400], ['TW/artists?relation=0&after=-1', 400], ['TW/artists?relation=0&after=1.5', 400], ['TW/artists?relation=0&after=9007199254740992', 400], ['TW/artists?relation=0&after=0%20OR%201=1', 400], ['ZZ/artists?relation=0', 404]]) {
        assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/v1/countries/${path}`)).status, status);
      }
    });
  } finally {
    await new Promise((resolve) => server.close(resolve)); await database.close(); await fixture.dispose();
  }
});
