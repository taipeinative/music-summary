const test = require('node:test');
const assert = require('node:assert/strict');
const Gallery = require('../public/js/gallery-model');

test('Gallery Album and Song filters affect counts and every page using table filter semantics', { skip: !process.env.PORTAL_TEST_DB }, async () => {
  const fixture = await require('./database-fixture').createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const get = async (mode, params, gallery = true) => {
    const query = new URLSearchParams({ ...(gallery ? { mode, groupBy: mode === 'songs' ? 'vocal' : 'type' } : {}), ...params });
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/${gallery ? 'gallery' : mode}?${query}`);
    return { status: response.status, data: await response.json() };
  };
  const ids = (rows) => rows.map((row) => row.id).sort((a, b) => a - b);
  const rule = (field, value, operator = 'eq') => ({ field, value, operator });
  try {
    await fixture.pool.query(`INSERT INTO albums(album_type,disc_count,release_date) SELECT 2,1,'2025-01-02' FROM generate_series(1,30);
      INSERT INTO album_titles(album_id,locale,title,normalized_title,fallback) SELECT album_id,1,'Gallery ' || album_id,'gallery ' || album_id,true FROM albums WHERE album_id > 1;`);
    for (const [mode, filters] of [
      ['albums', [rule('title', 'Test', 'contains')]],
      ['albums', [rule('artists', 'A', 'is')]],
      ['albums', [rule('album_type', '2'), rule('release_date', '2024-01-02'), rule('track_count', '15')]],
      ['songs', [rule('title', 'Song 1', 'contains')]],
      ['songs', [rule('artists', 'A', 'is'), rule('album', 'Test Album', 'is')]],
      ['songs', [rule('genre_tag', '3'), rule('duration', '3:00'), rule('vocal', '4')]],
      ['songs', [rule('locale', '32770')]],
      ['songs', [rule('media_tag', '1')]]
    ]) {
      const params = { filters: JSON.stringify([...filters, rule('id', '20', 'lte')]), pageSize: 100 };
      const actual = await get(mode, params);
      const expected = await get(mode, params, false);
      assert.equal(actual.status, 200, JSON.stringify(actual.data));
      assert.equal(expected.status, 200, JSON.stringify(expected.data));
      assert.deepEqual(ids(actual.data.groups.flatMap((group) => group.rows)), ids(expected.data.rows));
      assert.equal(actual.data.groups.reduce((sum, group) => sum + group.total, 0), expected.data.total);
    }
    for (const mode of ['songs', 'albums']) {
      const params = { filters: JSON.stringify([rule('id', '1', 'gt'), rule('id', '31', 'lte')]), sort: JSON.stringify([{ field: 'id', direction: 'desc' }]) };
      const first = (await get(mode, params)).data.groups[0];
      assert.equal(first.total, 30);
      assert.equal(first.rows.length, 24);
      const second = (await get(mode, { ...params, group: first.key, page: 2 })).data.groups[0];
      assert.equal(second.total, 30);
      assert.deepEqual([...first.rows, ...second.rows].map((row) => row.id), Array.from({ length: 30 }, (_, i) => 31 - i));
      assert.equal((await get(mode, { ...params, group: first.key, page: 99 })).data.groups[0].page, 1);
      assert.deepEqual((await get(mode, { filters: JSON.stringify([rule('title', 'No matching gallery record', 'is')]) })).data.groups, []);
      assert.equal((await get(mode, { filters: JSON.stringify([rule('bad_field', '1')]) })).status, 400);
    }
    assert.equal((await fixture.pool.query('SELECT count(*)::int AS n FROM change_log')).rows[0].n, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await database.close(); await fixture.dispose();
  }
});

test('Media hierarchy includes each game in its parent once and omits unused groups', () => {
  assert.ok(Gallery.modes.songs.includes('media'));
  assert.deepEqual(Gallery.catalog.media.map((g) => g.label), ['Anime', 'Drama', 'Game', 'Arcaea', 'Cities: Skylines', 'Cytus', 'Dancing Line', 'Deemo', "Friday Night Funkin'", 'Lanota', 'Phigros', 'Rotaeno', 'Voez']);
  const bits = 1n | 8n | 4096n;
  const counts = new Map(Gallery.catalog.media.filter((g) => (BigInt(g.mask) & bits) !== 0n).map((g) => [g.key, 1]));
  const groups = Gallery.groups('media', counts);
  assert.deepEqual(groups.map((g) => [g.label, g.depth]), [['Anime', 0], ['Game', 0], ['Arcaea', 1], ['Voez', 1]]);
});

test('Gallery keeps the requested taxonomy, hierarchy and high genre bits', () => {
  const bits = 256n | 1099511627776n;
  const counts = new Map(Gallery.catalog.genre.filter((g) => (BigInt(g.mask) & bits) !== 0n).map((g) => [g.key, 1]));
  const groups = Gallery.groups('genre', counts);
  assert.deepEqual(groups.map((g) => g.label), ['Dance', 'Bass', 'Color Bass', 'Trap']);
  assert.deepEqual(groups.map((g) => g.depth), [0, 1, 2, 1]);
  assert.deepEqual(Gallery.catalog.locale.find((g) => g.key === 'chinese').codes, [8192, 16384, 32768]);
  assert.deepEqual(Gallery.groups('tag', new Map([['4', 1], ['0', 2], ['1', 1]])).map((g) => g.label), ['No Tag', 'AI', 'VTuber']);
});
test('Gallery years include all actual years, newest decades first, with missing dates last', () => {
  const counts = new Map(['unknown', 'year:2019', 'decade:2010', 'year:2023', 'year:2026', 'decade:2020'].map((key) => [key, 1]));
  assert.deepEqual(Gallery.groups('year', counts).map((g) => g.label), ['2020s', '2026', '2023', '2010s', '2019', 'Unknown']);
});
