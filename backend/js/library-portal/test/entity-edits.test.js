const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('./database-fixture');
const { auditContext } = require('../src/audit');
// Python-owned transactions run with an explicit LIBRARY_PORTAL_PYTHON, or with PORTAL_TEST_AUTO_PYTHON=1 on the
// Python the Portal finds itself (the Documents folder's Python/music venv), so no machine path is needed.
const pythonTests = Boolean(process.env.LIBRARY_PORTAL_PYTHON || process.env.PORTAL_TEST_AUTO_PYTHON);

test('Indirect artist, album and song edits keep timestamps and audit atomic', { skip: !process.env.PORTAL_TEST_DB }, async (t) => {
  const fixture = await createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const meta = { changedBy: 'Portal regression', reason: 'Indirect entity edit' };
  const title = (value) => [{ locale: 1, title: value, fallback: true }];
  const request = async (url, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${url}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...meta, ...body })
    });
    const data = await response.json();
    return { status: response.status, data };
  };
  const stamps = async () => (await fixture.pool.query(`
    SELECT 'artists' AS entity, artist_id AS id, updated_at::text AS stamp FROM artists
    UNION ALL SELECT 'albums', album_id, updated_at::text FROM albums
    UNION ALL SELECT 'songs', song_id, updated_at::text FROM songs ORDER BY entity, id`)).rows;
  const resetStamps = () => fixture.pool.query("UPDATE artists SET updated_at = '2000-01-01'; UPDATE albums SET updated_at = '2000-01-01'; UPDATE songs SET updated_at = '2000-01-01'");
  const createSong = async (albums, artists = [{ artistId: 1 }], extra = {}) => {
    const groupId = (await fixture.pool.query("INSERT INTO entry_group(status, details) VALUES(0, '{}') RETURNING group_id")).rows[0].group_id;
    return request(`/entry-groups/${groupId}/status`, {
      status: 'CONFIRMED', createSong: true,
      songPlan: { song: { titles: title('Nested song'), duration: 180000, artists, albums } }, ...extra
    });
  };
  try {
    await t.test('Title, alias, authority, relation and album child changes touch only their owners', async () => {
      const cases = [
        ["UPDATE artist_titles SET title = title || ' edited' WHERE artist_id = 1 AND locale = 1", ['artists:1']],
        ["INSERT INTO artist_alias VALUES(2, 'New alias', 'new alias')", ['artists:2']],
        ["INSERT INTO artist_authorities VALUES(3, 1, 'test-authority')", ['artists:3']],
        ['DELETE FROM artist_relations WHERE artist_id = 1 AND ref_artist_id = 2', ['artists:1', 'artists:2']],
        ["UPDATE album_titles SET title = title || ' edited' WHERE album_id = 1", ['albums:1']],
        ["INSERT INTO album_authorities VALUES(1, 1, 'test-album-authority')", ['albums:1']],
        ['UPDATE album_track_counts SET track_count = track_count + 1 WHERE album_id = 1 AND disc_number = 1', ['albums:1']],
        ['UPDATE album_tracks SET song_id = 2 WHERE album_id = 1', ['albums:1', 'songs:1', 'songs:2']],
        ['DELETE FROM album_artists WHERE album_id = 1 AND artist_id = 3', ['albums:1', 'artists:3']],
        ['UPDATE song_artists SET artist_id = 2 WHERE song_id = 3 AND artist_id = 3', ['artists:2', 'artists:3', 'songs:3']],
        ["UPDATE song_titles SET title = title || ' edited' WHERE song_id = 4", ['songs:4']],
        ["INSERT INTO song_titles(song_id, locale, title, normalized_title, fallback) VALUES(5, 2, 'Added locale', 'added locale', false)", ['songs:5']],
        ['DELETE FROM song_locales WHERE song_id = 1 AND locale = 64', ['songs:1']],
        ["INSERT INTO song_authorities(song_id, authority, authority_code) VALUES(6, 1, 'test-song-authority')", ['songs:6']],
        ['UPDATE songs SET vocal = 1 WHERE song_id = 7', ['songs:7']],
        ["INSERT INTO song_play_counts(song_id, source_id, play_count, snapshot_date) VALUES(9, 1, 5, '2026-01-01')", []]
      ];
      for (const [sql, expected] of cases) {
        await resetStamps();
        const before = await stamps();
        await auditContext.run(meta, () => database.transaction((client) => client.query(sql)));
        const after = await stamps();
        assert.deepEqual(after.filter((row, index) => row.stamp !== before[index].stamp).map((row) => `${row.entity}:${row.id}`), expected, sql);
      }
    });
    await t.test('No-op and reverted child edits leave timestamps and logs unchanged', async () => {
      const before = await stamps();
      const count = (await fixture.pool.query('SELECT count(*) FROM change_log')).rows[0].count;
      await auditContext.run(meta, () => database.transaction(async (client) => {
        await client.query('UPDATE artist_titles SET title = title WHERE artist_id = 1');
        await client.query("INSERT INTO artist_alias VALUES(1, 'temporary', 'temporary')");
        await client.query("DELETE FROM artist_alias WHERE alias = 'temporary'");
      }));
      assert.deepEqual(await stamps(), before);
      assert.equal((await fixture.pool.query('SELECT count(*) FROM change_log')).rows[0].count, count);
    });
    await t.test('Editing a song title through the API updates its time and logs the song row', async () => {
      await resetStamps();
      const port = server.address().port;
      const detail = await fetch(`http://127.0.0.1:${port}/api/v1/songs/2`).then((response) => response.json());
      const before = (await fixture.pool.query('SELECT max(change_id)::int AS n FROM change_log')).rows[0].n || 0;
      const result = await request('/songs/2', { detail: { ...detail, titles: [...detail.titles, { locale: 8, title: 'Song 2', fallback: false }] } });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      assert.ok(!String(result.data.detail.updatedAt ?? result.data.detail.updated_at).startsWith('2000-01-01'), 'Details show the new time');
      const logs = (await fixture.pool.query(`SELECT table_name, old_data, new_data FROM change_log
        WHERE change_id > $1 AND row_pk->>'song_id' = '2' ORDER BY change_id`, [before])).rows;
      for (const table of ['song_titles', 'songs']) assert.ok(logs.some((row) => row.table_name === table), table);
      const songLog = logs.find((row) => row.table_name === 'songs');
      assert.notEqual(songLog.old_data.updated_at, songLog.new_data.updated_at);
      const changed = (await stamps()).filter((row) => row.entity === 'songs' && !row.stamp.startsWith('2000-01-01')).map((row) => `${row.entity}:${row.id}`);
      assert.deepEqual(changed, ['songs:2']);
    });
    await t.test('Creating a song updates existing artist metadata and album track timestamps', async () => {
      await resetStamps();
      const result = await createSong([{ albumId: 1, titles: title('Existing album'), discNumber: 1, trackNumber: 10 }], [
        { artistId: 1, artistTag: 3, metadataLoaded: true, titles: title('Edited inside new song'), aliases: ['Nested alias'], authorities: [] }
      ]);
      assert.equal(result.status, 200, JSON.stringify(result.data));
      for (const entity of ['artists', 'albums']) {
        const stamp = (await stamps()).find((row) => row.entity === entity && row.id === 1).stamp;
        assert.ok(!stamp.startsWith('2000-01-01'), entity);
        const key = entity === 'artists' ? 'artist_id' : 'album_id';
        const logs = (await fixture.pool.query(`SELECT old_data, new_data FROM change_log
          WHERE table_name = $1 AND row_pk->>$2 = '1' ORDER BY change_id DESC LIMIT 1`, [entity, key])).rows;
        assert.notEqual(logs[0].old_data.updated_at, logs[0].new_data.updated_at);
      }
      assert.equal((await fixture.pool.query('SELECT title FROM artist_titles WHERE artist_id = 1')).rows[0].title, 'Edited inside new song');
    });
    await t.test('Nested Create artist persists and links artists for Album and Compilation', async () => {
      for (const albumType of [2, 3]) {
        const name = `Nested artist ${albumType}`;
        const result = await createSong([{
          createMissing: true, titles: title(`New album ${albumType}`), albumType,
          discCount: 1, discNumber: 1, trackNumber: 1, trackCount: 1,
          artists: [{ createMissing: true, titles: title(name), aliases: ['Nested alias'], artistTag: 1 }]
        }]);
        assert.equal(result.status, 200, JSON.stringify(result.data));
        const rows = (await fixture.pool.query(`SELECT a.artist_id, aa.album_id FROM artist_titles a
          JOIN album_artists aa USING(artist_id) JOIN albums al USING(album_id)
          WHERE a.title = $1 AND al.album_type = $2`, [name, albumType])).rows;
        assert.equal(rows.length, 1, 'Created artist is linked to the new album');
        assert.equal((await fixture.pool.query("SELECT count(*)::int AS n FROM change_log WHERE table_name = 'artists' AND operation = 'INSERT' AND row_pk->>'artist_id' = $1", [String(rows[0].artist_id)])).rows[0].n, 1);
      }
      const empty = await createSong([{ createMissing: true, titles: title('Compilation without artists'), albumType: 3, artists: [] }]);
      assert.equal(empty.status, 200, JSON.stringify(empty.data));
    });
    await t.test('Creating songs appends existing album authority codes without replacing or duplicating them', async () => {
      const before = (await fixture.pool.query('SELECT authority, authority_code FROM album_authorities WHERE album_id = 1 ORDER BY authority, authority_code')).rows;
      await resetStamps();
      const album = { albumId: 1, authorities: [{ authority: 1, code: 'nested-album-code' }, { authority: 1, code: 'nested-album-code' }] };
      const result = await createSong([album]);
      assert.equal(result.status, 200, JSON.stringify(result.data));
      const after = (await fixture.pool.query('SELECT authority, authority_code FROM album_authorities WHERE album_id = 1 ORDER BY authority, authority_code')).rows;
      assert.equal(after.length, before.length + 1);
      for (const row of before) assert.ok(after.some((item) => item.authority === row.authority && item.authority_code === row.authority_code));
      assert.ok(after.some((row) => row.authority === 1 && row.authority_code === 'nested-album-code'));
      const changedStamp = (await stamps()).find((row) => row.entity === 'albums' && row.id === 1).stamp;
      assert.ok(!changedStamp.startsWith('2000-01-01'));
      const logs = (await fixture.pool.query("SELECT * FROM change_log WHERE table_name = 'album_authorities' AND new_data->>'authority_code' = 'nested-album-code'")).rows;
      assert.equal(logs.length, 1); assert.equal(logs[0].operation, 'INSERT'); assert.equal(logs[0].changed_by, meta.changedBy); assert.equal(logs[0].reason, meta.reason);
      const detail = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/albums/1`).then((response) => response.json());
      assert.ok(detail.authorities.some((row) => row.code === 'nested-album-code'));
      assert.equal((await createSong([album])).status, 200);
      assert.equal((await fixture.pool.query("SELECT count(*)::int AS n FROM change_log WHERE table_name = 'album_authorities' AND new_data->>'authority_code' = 'nested-album-code'")).rows[0].n, 1);
      assert.equal((await stamps()).find((row) => row.entity === 'albums' && row.id === 1).stamp, changedStamp);
    });
    await t.test('Creating a song saves edits to an existing album title and release date', async () => {
      await resetStamps();
      const album = {
        albumId: 1,
        titles: title('Renamed during song creation'),
        releaseDate: '2025-05-06',
        authorities: [{ authority: 1, code: 'album-title-date-code' }]
      };
      const result = await createSong([album]);
      assert.equal(result.status, 200, JSON.stringify(result.data));
      const detail = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/albums/1`).then((response) => response.json());
      assert.equal(detail.titles.find((row) => row.fallback).title, 'Renamed during song creation');
      assert.equal(String(detail.releaseDate).slice(0, 10), '2025-05-06');
      assert.ok(detail.authorities.some((row) => row.code === 'album-title-date-code'));
      assert.ok(!(await stamps()).find((row) => row.entity === 'albums' && row.id === 1).stamp.startsWith('2000-01-01'));
      const changes = (await fixture.pool.query(`
        SELECT table_name, operation, changed_by, reason FROM change_log
        WHERE table_name IN ('album_titles', 'albums')
          AND (row_pk->>'album_id') = '1'
          AND reason = $1
        ORDER BY change_id DESC LIMIT 2
      `, [meta.reason])).rows;
      assert.deepEqual(new Set(changes.map((row) => row.table_name)), new Set(['album_titles', 'albums']));
      assert.ok(changes.every((row) => row.changed_by === meta.changedBy));
      const stamp = (await stamps()).find((row) => row.entity === 'albums' && row.id === 1).stamp;
      assert.equal((await createSong([album])).status, 200);
      assert.equal((await stamps()).find((row) => row.entity === 'albums' && row.id === 1).stamp, stamp);
    });
    await t.test('ID-only album references preserve titles and release date', async () => {
      const before = (await fixture.pool.query('SELECT title FROM album_titles WHERE album_id = 1')).rows;
      const date = (await fixture.pool.query('SELECT release_date::text AS value FROM albums WHERE album_id = 1')).rows[0].value;
      assert.equal((await createSong([{ albumId: 1 }])).status, 200);
      assert.deepEqual((await fixture.pool.query('SELECT title FROM album_titles WHERE album_id = 1')).rows, before);
      assert.equal((await fixture.pool.query('SELECT release_date::text AS value FROM albums WHERE album_id = 1')).rows[0].value, date);
    });
    await t.test('Authority owned by another album rejects the request and rolls back earlier additions', async () => {
      const owner = (await fixture.pool.query('INSERT INTO albums(album_type) VALUES(2) RETURNING album_id')).rows[0].album_id;
      await fixture.pool.query("INSERT INTO album_authorities VALUES($1, 1, 'z-owned-code')", [owner]);
      const before = await stamps();
      const songCount = (await fixture.pool.query('SELECT count(*) FROM songs')).rows[0].count;
      const logCount = (await fixture.pool.query('SELECT count(*) FROM change_log')).rows[0].count;
      const result = await createSong([{ albumId: 1, authorities: [{ authority: 1, code: 'a-rollback-code' }, { authority: 1, code: 'z-owned-code' }] }]);
      assert.equal(result.status, 409, JSON.stringify(result.data));
      assert.equal((await fixture.pool.query("SELECT album_id FROM album_authorities WHERE authority_code = 'z-owned-code'")).rows[0].album_id, owner);
      assert.equal((await fixture.pool.query("SELECT * FROM album_authorities WHERE authority_code = 'a-rollback-code'")).rows.length, 0);
      assert.equal((await fixture.pool.query('SELECT count(*) FROM songs')).rows[0].count, songCount);
      assert.equal((await fixture.pool.query('SELECT count(*) FROM change_log')).rows[0].count, logCount);
      assert.deepEqual(await stamps(), before);
    });
    await t.test('Nested Create artist links to an existing album without replacing its artists', async () => {
      const previous = (await fixture.pool.query('SELECT artist_id, display_order FROM album_artists WHERE album_id = 1 ORDER BY display_order')).rows;
      await resetStamps();
      const result = await createSong([{ albumId: 1, titles: title('Existing album'), albumType: 3,
        artists: [{ createMissing: true, titles: title('Added to existing album') }] }]);
      assert.equal(result.status, 200, JSON.stringify(result.data));
      const rows = (await fixture.pool.query(`SELECT aa.artist_id, aa.display_order, t.title FROM album_artists aa
        JOIN artist_titles t ON t.artist_id = aa.artist_id AND t.fallback WHERE album_id = 1 ORDER BY display_order`)).rows;
      assert.deepEqual(rows.slice(0, -1).map(({ artist_id, display_order }) => ({ artist_id, display_order })), previous);
      assert.equal(rows.at(-1).title, 'Added to existing album');
      assert.ok(!(await stamps()).find((row) => row.entity === 'albums' && row.id === 1).stamp.startsWith('2000-01-01'));
    });
    await t.test('Audit failure restores timestamps and removes all nested inserts', async () => {
      const before = await stamps();
      const logs = (await fixture.pool.query('SELECT count(*) FROM change_log')).rows[0].count;
      await fixture.pool.query("ALTER TABLE change_log ADD CONSTRAINT reject_nested_audit CHECK (reason <> 'reject nested edit')");
      try {
        const result = await createSong([
          { albumId: 1, titles: title('Audit rollback title'), releaseDate: '2028-08-09', discNumber: 1, trackNumber: 99, authorities: [{ authority: 1, code: 'audit-rollback-code' }] },
          { createMissing: true, titles: title('Rollback album'), albumType: 3, artists: [{ createMissing: true, titles: title('Rollback artist') }] }
        ], [{ artistId: 1, metadataLoaded: true, titles: title('Rollback title'), artistTag: 3 }], { reason: 'reject nested edit' });
        assert.equal(result.status, 500, JSON.stringify(result.data));
        assert.deepEqual(await stamps(), before);
        assert.equal((await fixture.pool.query('SELECT count(*) FROM change_log')).rows[0].count, logs);
        assert.equal((await fixture.pool.query("SELECT * FROM artist_titles WHERE title LIKE 'Rollback%'")).rows.length, 0);
        assert.equal((await fixture.pool.query('SELECT * FROM album_tracks WHERE track_number = 99')).rows.length, 0);
        assert.equal((await fixture.pool.query("SELECT * FROM album_authorities WHERE authority_code = 'audit-rollback-code'")).rows.length, 0);
        assert.equal((await fixture.pool.query("SELECT * FROM album_titles WHERE title = 'Audit rollback title'")).rows.length, 0);
        assert.equal((await fixture.pool.query("SELECT release_date::text AS value FROM albums WHERE album_id = 1")).rows[0].value, '2025-05-06');
      } finally { await fixture.pool.query('ALTER TABLE change_log DROP CONSTRAINT reject_nested_audit'); }
    });
    if (pythonTests) await t.test('Python-owned transactions share timestamp updates and no-op behavior', async () => {
      const { pythonTransaction } = require('../src/python-client');
      await resetStamps();
      await pythonTransaction(fixture.config, meta, (client) => client.query("UPDATE album_titles SET title = title || ' Python' WHERE album_id = 1"));
      assert.ok(!(await stamps()).find((row) => row.entity === 'albums' && row.id === 1).stamp.startsWith('2000-01-01'));
      const before = await stamps();
      await pythonTransaction(fixture.config, meta, (client) => client.query('UPDATE album_titles SET title = title WHERE album_id = 1'));
      assert.deepEqual(await stamps(), before);
      await fixture.pool.query("ALTER TABLE change_log ADD CONSTRAINT reject_python_timestamp CHECK (reason <> 'reject timestamp')");
      try {
        await assert.rejects(() => pythonTransaction(fixture.config, { ...meta, reason: 'reject timestamp' },
          (client) => client.query("INSERT INTO artist_alias VALUES(1, 'rollback python', 'rollback python')")));
        assert.deepEqual(await stamps(), before);
        assert.equal((await fixture.pool.query("SELECT * FROM artist_alias WHERE alias = 'rollback python'")).rows.length, 0);
      } finally { await fixture.pool.query('ALTER TABLE change_log DROP CONSTRAINT reject_python_timestamp'); }
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await database.close();
    await fixture.dispose();
  }
});
