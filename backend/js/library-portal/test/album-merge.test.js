const test = require('node:test');
const assert = require('node:assert/strict');
const { createFixture } = require('./database-fixture');

test('Album merge API previews, preserves relationships and audits atomically', { skip: !process.env.PORTAL_TEST_DB }, async (t) => {
  const fixture = await createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const meta = { changedBy: 'Merge test', reason: 'Merge albums regression' };
  const call = async (id, body) => {
    const response = await fetch(`${base}/albums/${id}/merge`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
    const source = (await fixture.pool.query("INSERT INTO albums(album_type,artwork,disc_count,release_date) VALUES(3,'source-cover.jpg',3,'2020-01-01') RETURNING album_id")).rows[0].album_id;
    const artist = (await fixture.pool.query('INSERT INTO artists(artist_tag) VALUES(0) RETURNING artist_id')).rows[0].artist_id;
    await fixture.pool.query(`INSERT INTO album_titles(album_id,locale,title,normalized_title,fallback) VALUES($1,1,'Source title','source title',true),($1,2,'English source','english source',false);
    `, [source]);
    await fixture.pool.query('INSERT INTO album_artists VALUES($1,3,1),($1,$2,2)', [source, artist]);
    await fixture.pool.query("INSERT INTO album_authorities VALUES($1,1,'source-code')", [source]);
    await fixture.pool.query('INSERT INTO album_tracks VALUES($1,1,1,1),($1,2,2,2)', [source]);
    await fixture.pool.query('INSERT INTO album_track_counts VALUES($1,1,5),($1,2,9),($1,3,1)', [source]);
    let preview;
    await t.test('Artist preview includes retained titles and aliases, source locale, named relation additions and duplicates', async () => {
      await fixture.pool.query("INSERT INTO artist_titles VALUES($1,true,32768,'新藝名','新藝名')", [artist]);
      await fixture.pool.query("INSERT INTO artist_alias VALUES($1,'Alias A','alias a'),($1,'New alias','new alias')", [artist]);
      await fixture.pool.query('INSERT INTO artist_relations VALUES($1,2,1),($1,3,1)', [artist]);
      const before = await snapshot();
      const response = await fetch(`${base}/artists/${artist}/merge`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({targetArtistId:1,dryRun:true}) });
      const result = await response.json();
      assert.equal(response.status, 200, JSON.stringify(result));
      assert.ok(result.display.titles.some((row) => row.title === 'A' && row.fallback));
      assert.ok(result.display.aliases.some((row) => row.alias === 'Alias A' && row.action === 'keep'));
      assert.ok(result.display.aliases.some((row) => row.alias === 'Alias A' && row.action === 'skip-duplicate'));
      assert.ok(result.display.aliases.some((row) => row.locale === 'zh-hant' && row.source === 'title'));
      assert.ok(result.display.relations.some((row) => row.id === 2 && row.title === 'C' && row.action === 'skip-duplicate'));
      assert.ok(result.display.relations.some((row) => row.id === 3 && row.title === 'B' && row.action === 'add'));
      assert.deepEqual(await snapshot(), before);
    });
    await t.test('Preview has no writes and describes target priority, deduplication and moved tracks', async () => {
      const before = await snapshot();
      const result = await call(source, { targetAlbumId: 1, dryRun: true });
      assert.equal(result.status, 200, JSON.stringify(result.data)); preview = result.data;
      assert.deepEqual(await snapshot(), before);
      assert.equal(preview.canMerge, true); assert.equal(preview.fields.album_type, 2);
      assert.equal(preview.fields.artwork, 'source-cover.jpg'); assert.equal(preview.fields.disc_count, 3);
      assert.deepEqual(preview.tracks.map((row) => row.action), ['skip-duplicate', 'move']);
      assert.deepEqual(preview.artists.map((row) => row.action), ['skip-duplicate', 'add']);
      assert.deepEqual(preview.trackCounts.map((row) => row.track_count), [8, 9, 1]);
      assert.ok(preview.warnings.some((text) => text.includes('Source title')));
      assert.equal(preview.display.titles.find((row) => row.title === 'Test Album').action, 'conflict');
      assert.equal(preview.display.titles.find((row) => row.title === 'Source title').action, 'conflict');
      assert.equal(preview.display.titles.find((row) => row.title === 'English source').action, 'add');
      assert.equal(preview.display.artists.find((row) => row.artist_id === 1).title, 'A');
      assert.equal(preview.display.tracks[0].title, 'Song 1');
      assert.equal(preview.display.trackCounts.find((row) => row.disc_number === 2).action, 'add');
    });
    await t.test('Invalid IDs, missing metadata and unreviewed writes cannot change data', async () => {
      const before = await snapshot();
      for (const id of [source, -1, 1.5, 2147483648]) {
        assert.equal((await call(source, { targetAlbumId: id, dryRun: true })).status, 400);
      }
      assert.equal((await call(source, { targetAlbumId: 99999, dryRun: true })).status, 404);
      assert.equal((await call(99999, { targetAlbumId: 1, dryRun: true })).status, 404);
      assert.equal((await call(source, { targetAlbumId: 1, previewToken: preview.previewToken })).status, 400);
      assert.equal((await call(source, { targetAlbumId: 1, ...meta })).status, 409);
      assert.deepEqual(await snapshot(), before);
    });
    await t.test('Conflicting track positions block preview completion and execution', async () => {
      await fixture.pool.query('UPDATE album_tracks SET song_id = 3 WHERE album_id = $1 AND disc_number = 1', [source]);
      const before = await snapshot();
      const result = await call(source, { targetAlbumId: 1, dryRun: true });
      assert.equal(result.data.canMerge, false); assert.match(result.data.conflicts[0], /source song 3.*target song 1/);
      assert.equal((await call(source, { targetAlbumId: 1, previewToken: result.data.previewToken, ...meta })).status, 409);
      assert.deepEqual(await snapshot(), before);
      await fixture.pool.query('UPDATE album_tracks SET song_id = 1 WHERE album_id = $1 AND disc_number = 1', [source]);
    });
    await t.test('Changes after preview require a new preview', async () => {
      await fixture.pool.query("UPDATE album_titles SET title = 'Changed source' WHERE album_id = $1 AND locale = 2", [source]);
      const before = await snapshot();
      const result = await call(source, { targetAlbumId: 1, previewToken: preview.previewToken, ...meta });
      assert.equal(result.status, 409); assert.match(result.data.message, /Preview Merge again/);
      assert.deepEqual(await snapshot(), before);
      preview = (await call(source, { targetAlbumId: 1, dryRun: true })).data;
    });
    await t.test('Audit failure restores every parent, child, timestamp and log', async () => {
      await fixture.pool.query("ALTER TABLE change_log ADD CONSTRAINT reject_album_merge CHECK (reason <> 'reject merge')");
      try {
        const before = await snapshot();
        const result = await call(source, { ...meta, reason: 'reject merge', targetAlbumId: 1, previewToken: preview.previewToken });
        assert.equal(result.status, 500, JSON.stringify(result.data));
        assert.deepEqual(await snapshot(), before);
      } finally { await fixture.pool.query('ALTER TABLE change_log DROP CONSTRAINT reject_album_merge'); }
    });
    await t.test('Commit transfers all data, deletes only source album and records actual changes', async () => {
      const result = await call(source, { ...meta, targetAlbumId: 1, previewToken: preview.previewToken });
      assert.equal(result.status, 200, JSON.stringify(result.data)); assert.equal(result.data.detail.id, 1);
      assert.equal((await fixture.pool.query('SELECT * FROM albums WHERE album_id = $1', [source])).rowCount, 0);
      const titles = (await fixture.pool.query('SELECT title,fallback FROM album_titles WHERE album_id = 1 ORDER BY locale')).rows;
      assert.deepEqual(titles, [{ title: 'Test Album', fallback: true }, { title: 'Changed source', fallback: false }]);
      assert.deepEqual((await fixture.pool.query('SELECT artist_id FROM album_artists WHERE album_id = 1 ORDER BY display_order')).rows.map((row) => row.artist_id), [1,2,3,artist]);
      assert.equal((await fixture.pool.query('SELECT album_id FROM album_authorities WHERE authority_code = $1', ['source-code'])).rows[0].album_id, 1);
      assert.equal((await fixture.pool.query('SELECT * FROM album_tracks WHERE album_id = 1')).rowCount, 2);
      assert.equal((await fixture.pool.query('SELECT count(*)::int AS n FROM songs')).rows[0].n, 125);
      const logs = (await fixture.pool.query('SELECT * FROM change_log')).rows;
      for (const table of ['albums', 'album_titles', 'album_artists', 'album_authorities', 'album_tracks', 'album_track_counts']) assert.ok(logs.some((row) => row.table_name === table), table);
      assert.equal(logs.filter((row) => row.table_name === 'albums' && row.operation === 'DELETE').length, 1);
      const targetLog = logs.find((row) => row.table_name === 'albums' && row.operation === 'UPDATE');
      assert.notEqual(targetLog.old_data.updated_at, targetLog.new_data.updated_at);
      assert.ok(logs.every((row) => row.changed_by === meta.changedBy && row.reason === meta.reason));
      assert.equal((await call(source, { ...meta, targetAlbumId: 1, previewToken: preview.previewToken })).status, 404);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve)); await database.close(); await fixture.dispose();
  }
});

test('Album type and thumbnail keep configured target values, including Single zero', async () => {
  const { albumMergePlan } = require('../src/album-merge');
  for (const [type, artwork, expectedType, expectedArtwork] of [[0, 'target.jpg', 0, 'target.jpg'], [null, null, 2, 'source.jpg'], [2, ' ', 2, 'source.jpg']]) {
    const client = { query: async (sql) => ({ rows: sql.startsWith('SELECT * FROM albums ')
      ? [{album_id:1,album_type:2,artwork:'source.jpg'}, {album_id:2,album_type:type,artwork}]
      : [] }) };
    const plan = await albumMergePlan(client, 1, 2);
    assert.equal(plan.fields.album_type, expectedType);
    assert.equal(plan.fields.artwork, expectedArtwork);
  }
});
