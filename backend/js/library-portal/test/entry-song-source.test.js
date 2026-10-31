const test = require('node:test');
const assert = require('node:assert/strict');
const { entrySongSource, authorityCodes } = require('../src/entry-song-source');
const { createFixture } = require('./database-fixture');

test('iTunes artists without codes retain labels and fall back to primary artist or raw artist', () => {
  for (const [raw, expected] of [
    [{ artist: [], artist_label: [], 'artist_primary 2512': '周杰倫' }, ['周杰倫']],
    [{ artist: [], artist_label: [] }, ['Raw artist']],
    [{ artist: ['0'], artist_label: ['Name only'] }, ['Name only']],
    [{ artist: [], artist_label: ['First', 'Second'] }, ['First', 'Second']],
    [{ artist: null, artist_label: null, 'artist_primary 2504': 'Older artist' }, ['Older artist']]
  ]) assert.deepEqual(entrySongSource({ source_type: 2, raw_artist: 'Raw artist', raw_json: raw }).namedArtists, expected);
});

test('Name-only iTunes artists match unique titles or aliases and keep unknown or ambiguous names editable', { skip: !process.env.PORTAL_TEST_DB }, async () => {
  const fixture = await createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const request = async (route, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${route}`, body ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changedBy: 'Name fallback test', reason: 'Create from name-only iTunes entry', ...body }) } : {});
    return { status: response.status, data: await response.json() };
  };
  try {
    await fixture.pool.query('UPDATE sources SET source_type = 2 WHERE source_id = 1');
    await fixture.pool.query("UPDATE artist_titles SET title = '周杰倫', normalized_title = '周杰倫' WHERE artist_id = 1 AND locale = 1; INSERT INTO artist_authorities VALUES(1,1,'88001'); INSERT INTO artist_alias VALUES(1,'Shared','shared'),(2,'Shared','shared')");
    const cases = [
      ['周杰倫', { artist: [], artist_label: [], 'artist_primary 2512': '周杰倫' }, 1],
      ['Alias A', { artist: [], artist_label: [] }, 1],
      ['C', { artist: ['0'], artist_label: ['C'] }, 2],
      ['New name', { artist: [], artist_label: ['New name'] }, null],
      ['Shared', { artist: [], artist_label: [], 'artist_primary 2512': 'Shared' }, null]
    ];
    const previews = [];
    for (const [index, [name, raw, artistId]] of cases.entries()) {
      const entry = (await fixture.pool.query("INSERT INTO entries(source_id,source_item_id,raw_title,raw_artist,raw_album,normalized_title,normalized_artist,normalized_album,raw_duration,raw_json) VALUES(1,$1,'Name-only song',$2,'','name-only song',lower($2),'',180000,$3) RETURNING entry_id", [100 + index, name, JSON.stringify(raw)])).rows[0].entry_id;
      const created = await request(`/entries/${entry}`, { detail: { entryGroupMode: 'new' } });
      assert.equal(created.status, 200, JSON.stringify(created.data));
      const groupId = created.data.detail.entryGroupId;
      const result = await request(`/entry-groups/${groupId}/song-preview`);
      assert.equal(result.status, 200, JSON.stringify(result.data));
      const preview = result.data;
      assert.equal(preview.song.artists.length, 1, name);
      const artist = preview.song.artists[0];
      assert.equal(artist.artistId, artistId, name);
      assert.ok(!preview.errors.includes('No artist authority was found in grouped entries.'), name);
      if (artistId) {
        assert.deepEqual(preview.errors, [], name);
        assert.equal(artist.metadataLoaded, true);
        if (artistId === 1) assert.equal(artist.authorities[0].code, '88001');
        else assert.deepEqual(artist.authorities, []);
      } else {
        assert.equal(artist.title, name);
        assert.equal(artist.titles[0].title, name);
        assert.equal(artist.titles[0].fallback, true);
        assert.deepEqual(artist.authorities, []);
        assert.ok(preview.errors.some((error) => error.includes('Select an existing artist')));
      }
      assert.deepEqual((await fixture.pool.query('SELECT raw_json FROM entries WHERE entry_id = $1', [entry])).rows[0].raw_json, raw);
      previews.push({ groupId, preview });
    }
    for (const index of [0, 2, 3]) {
      const { groupId, preview } = previews[index];
      if (index === 3) {
        const rejected = await request(`/entry-groups/${groupId}/status`, { status: 'CONFIRMED', createSong: true, songPlan: preview });
        assert.equal(rejected.status, 409);
        preview.song.artists[0].createMissing = true;
      }
      const result = await request(`/entry-groups/${groupId}/status`, { status: 'CONFIRMED', createSong: true, songPlan: preview });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      const artists = (await fixture.pool.query('SELECT sa.artist_id FROM song_artists sa JOIN entry_group g ON g.canonical_song_id = sa.song_id WHERE g.group_id = $1', [groupId])).rows;
      assert.equal(artists.length, 1);
      if (index !== 3) assert.equal(artists[0].artist_id, index === 0 ? 1 : 2);
      else {
        const id = artists[0].artist_id;
        assert.equal((await fixture.pool.query('SELECT title FROM artist_titles WHERE artist_id = $1', [id])).rows[0].title, 'New name');
        assert.equal((await fixture.pool.query('SELECT * FROM artist_authorities WHERE artist_id = $1', [id])).rows.length, 0);
        assert.ok((await fixture.pool.query("SELECT 1 FROM change_log WHERE table_name = 'artists' AND changed_by = 'Name fallback test' AND row_pk->>'artist_id' = $1", [String(id)])).rows.length);
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve)); await database.close(); await fixture.dispose();
  }
});

test('Legacy iTunes song plans read titles and Apple authorities without mutating snapshots or using private IDs', () => {
  const raw = { 'name 2512': 'Legacy title', apple_music: ['123', '0', '123', '456'], artist: ['0', '789'], artist_label: ['Unknown artist', 'Known artist'], isrc: ['TEST123'], legacy_id: 999, 'id 2512': 888 };
  const entry = { source_type: 2, source_item_id: 777, raw_json: raw };
  const before = JSON.stringify(entry);
  const result = entrySongSource(entry);
  assert.deepEqual(result.raw_json.songs[0].title, { und: 'Legacy title' });
  assert.deepEqual(result.raw_json.songs[0].id, ['123', '456']);
  assert.deepEqual(result.raw_json.songs[0].artistID, ['789']);
  assert.deepEqual(result.raw_json.artists, [{ id: null, title: 'Unknown artist' }, { id: '789', title: 'Known artist' }]);
  assert.deepEqual(result.namedArtists, ['Unknown artist']);
  assert.equal(JSON.stringify(entry), before);
  assert.deepEqual(authorityCodes('123, 0, 456, 123, '), ['123', '456']);
  assert.deepEqual(authorityCodes(null), []);
  assert.deepEqual(entrySongSource({ source_type: 2, raw_title: 'Entry title', raw_json: {} }).raw_json.songs[0].title, { und: 'Entry title' });
  assert.deepEqual(entrySongSource({ source_type: 2, raw_json: { 'name 2504': 'Older title' } }).raw_json.songs[0].title, { und: 'Older title' });
  const expanded = { source_type: 2, raw_json: { songs: [{ id: '123', title: { en: 'Expanded title' } }] } };
  assert.equal(entrySongSource(expanded), expanded);
  const apple = { source_type: 1, raw_json: raw };
  assert.equal(entrySongSource(apple), apple);
});

test('iTunes Entry creates a group and prefills a new song with titles and authorities, with audited atomic writes', { skip: !process.env.PORTAL_TEST_DB }, async () => {
  const fixture = await createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const request = async (route, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${route}`, body ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changedBy: 'iTunes regression', reason: 'Create iTunes song', ...body }) } : {});
    return { status: response.status, data: await response.json() };
  };
  const snapshot = async () => {
    const result = {};
    for (const table of [...Object.keys(require('../src/audit-tables.json')), 'change_log']) result[table] = (await fixture.pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
    return result;
  };
  try {
    const sourceId = (await fixture.pool.query("INSERT INTO sources(source_type,source_file,export_date,import_date) VALUES(2,'legacy-itunes.csv','2025-12-26',now()) RETURNING source_id")).rows[0].source_id;
    const raw = { 'name 2512': 'Legacy iTunes title', apple_music: ['99001', '0', '99002', '99001'], artist: ['88001', '0', '88002'], artist_label: ['First artist', '', 'Second artist'], isrc: ['TESTISRC'], release_date: '2020-01-02', 'id 2512': 555 };
    await fixture.pool.query('UPDATE entries SET source_id = $1, raw_title = $2, raw_json = $3 WHERE entry_id = 4', [sourceId, raw['name 2512'], JSON.stringify(raw)]);
    await fixture.pool.query("INSERT INTO artist_authorities VALUES(1,1,'88001'),(2,1,'88002')");
    const group = await request('/entries/4', { detail: { entryGroupMode: 'new' } });
    assert.equal(group.status, 200, JSON.stringify(group.data));
    const groupId = group.data.detail.entryGroupId;
    const beforePreview = await snapshot();
    let preview = await request(`/entry-groups/${groupId}/song-preview`);
    assert.equal(preview.status, 200, JSON.stringify(preview.data));
    assert.deepEqual(preview.data.errors, []);
    assert.deepEqual(preview.data.song.titles.map((row) => [row.title, row.locale, row.fallback]), [['Legacy iTunes title', 1, true]]);
    assert.deepEqual(preview.data.song.artists.map((row) => row.artistId), [1, 2]);
    assert.deepEqual(preview.data.song.authorities.map((row) => [row.authority, row.code]), [[0, 'TESTISRC'], [1, '99001'], [1, '99002']]);
    assert.deepEqual(await snapshot(), beforePreview);
    // Unknown artists still get their source name/code for the editor, without inventing a DB artist ID.
    await fixture.pool.query('UPDATE entries SET raw_json = $1 WHERE entry_id = 4', [JSON.stringify({ ...raw, artist: ['88003'], artist_label: ['New artist'] })]);
    const missing = (await request(`/entry-groups/${groupId}/song-preview`)).data;
    assert.equal(missing.song.artists[0].title, 'New artist');
    assert.equal(missing.song.artists[0].artistId, null);
    assert.equal(missing.song.artists[0].authorities[0].code, '88003');
    assert.ok(missing.errors.some((error) => error.includes('Referenced artist authority was not found')));
    await fixture.pool.query('UPDATE entries SET raw_json = $1 WHERE entry_id = 4', [JSON.stringify(raw)]);
    // A mixed Apple Music/iTunes group keeps both formats and deduplicates shared artist codes.
    await fixture.pool.query('UPDATE entries SET raw_json = $1 WHERE entry_id = 1', [JSON.stringify({ songs: [{ id: '99003', artistID: ['88001'], title: { und: 'Legacy iTunes title' } }] })]);
    await fixture.pool.query('INSERT INTO entry_group_entries(group_id,entry_id) VALUES($1,1)', [groupId]);
    preview = await request(`/entry-groups/${groupId}/song-preview`);
    assert.deepEqual(preview.data.errors, []);
    assert.equal(preview.data.song.artists.length, 2);
    const create = (extra = {}) => request(`/entry-groups/${groupId}/status`, { status: 'CONFIRMED', createSong: true, songPlan: preview.data, ...extra });
    await fixture.pool.query("INSERT INTO song_authorities VALUES(1,1,'99002')");
    assert.equal((await create()).status, 409);
    await fixture.pool.query("DELETE FROM song_authorities WHERE authority = 1 AND authority_code = '99002'");
    await fixture.pool.query("ALTER TABLE change_log ADD CONSTRAINT reject_itunes_audit CHECK (reason <> 'reject iTunes audit')");
    const beforeFailure = await snapshot();
    assert.equal((await create({ reason: 'reject iTunes audit' })).status, 500);
    assert.deepEqual(await snapshot(), beforeFailure);
    await fixture.pool.query('ALTER TABLE change_log DROP CONSTRAINT reject_itunes_audit');
    const result = await create();
    assert.equal(result.status, 200, JSON.stringify(result.data));
    const songId = (await fixture.pool.query('SELECT canonical_song_id FROM entry_group WHERE group_id = $1', [groupId])).rows[0].canonical_song_id;
    assert.ok(songId);
    assert.deepEqual((await fixture.pool.query('SELECT authority_code FROM song_authorities WHERE song_id = $1 ORDER BY authority_code', [songId])).rows.map((row) => row.authority_code), ['99001', '99002', '99003', 'TESTISRC']);
    assert.deepEqual((await fixture.pool.query('SELECT artist_id FROM song_artists WHERE song_id = $1 ORDER BY display_order', [songId])).rows.map((row) => row.artist_id), [1, 2]);
    assert.equal((await fixture.pool.query('SELECT title FROM song_titles WHERE song_id = $1', [songId])).rows[0].title, 'Legacy iTunes title');
    assert.equal((await fixture.pool.query('SELECT count(*)::int AS n FROM entry_mapping WHERE song_id = $1 AND status = 1', [songId])).rows[0].n, 2);
    assert.deepEqual((await fixture.pool.query('SELECT raw_json FROM entries WHERE entry_id = 4')).rows[0].raw_json, raw);
    const logs = (await fixture.pool.query("SELECT DISTINCT table_name FROM change_log WHERE changed_by = 'iTunes regression' AND reason = 'Create iTunes song'")).rows.map((row) => row.table_name);
    for (const table of ['songs', 'song_titles', 'song_authorities', 'song_artists', 'entry_mapping', 'entry_group']) assert.ok(logs.includes(table), table);
  } finally {
    await new Promise((resolve) => server.close(resolve)); await database.close(); await fixture.dispose();
  }
});
