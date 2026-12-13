const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const PortalModel = require('../public/js/portal-model');

function renderer(globals = {}) {
  const context = vm.createContext({ PortalModel, URLSearchParams, setTimeout, clearTimeout, fetch: () => { throw new Error('Unexpected network call'); }, ...globals });
  let source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  source = source.slice(0, source.indexOf("$('login-form').addEventListener('submit', handleLogin);"));
  for (const [file, code] of [['js/app-config.js', null], ['js/api-client.js', null], ['app.js', source]]) {
    vm.runInContext(code ?? fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), context, { filename: file });
  }
  return (code) => vm.runInContext(code, context);
}

class FakeAudio {
  constructor(src) { this.src = src; this.paused = true; this.currentTime = 0; this.duration = 40; this.listeners = {}; FakeAudio.created.push(this); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  emit(type) { (this.listeners[type] || []).forEach((listener) => listener()); }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}
function fakeButton(container = null) {
  const value = { classes: new Set(), attributes: {}, icon: { innerHTML: '' }, props: {} };
  value.classList = { add: (name) => value.classes.add(name), remove: (name) => value.classes.delete(name), toggle: (name, on) => (on ? value.classes.add(name) : value.classes.delete(name)) };
  value.setAttribute = (name, v) => { value.attributes[name] = String(v); };
  value.style = { setProperty: (name, v) => { value.props[name] = v; } };
  value.querySelector = (selector) => (selector === '.gallery-play-icon' ? value.icon : null);
  value.closest = () => container;
  return value;
}

test('Album, Artist and Song table rows put a ring play button before the ID, beside the row button', () => {
  const run = renderer();
  run("state.table.key = 'album'; state.table.columns = ['album_id', 'title']; state.rows = [{ album_id: 1, title: 'A<b>', preview_audio: ' https://a.test/1.m4a ' }, { album_id: 2, title: 'B', preview_audio: null }]");
  const html = run('renderTableDataTable()');
  assert.match(html, /<div class="changelog-table has-preview"/, 'The ID column leaves room for the button on every row');
  assert.deepEqual([...html.matchAll(/data-table-play="(\d+)"/g)].map((m) => m[1]), ['1'], 'Only rows with a preview track get a button');
  // A button cannot hold a button: the play button comes first in the row's wrapper, then the row button.
  assert.match(html, /<div class="table-line"><button type="button" class="gallery-play table-play is-small" data-table-play="1" title="Play preview of A&lt;b&gt;" aria-label="Play preview of A&lt;b&gt;" style="--progress: 0"><svg class="gallery-play-ring"[^]*?<\/button>\s*<button class="changelog-row" type="button" data-key="table-0" data-index="0" data-id="1">/);
  assert.match(html, /<div class="table-line">\s*<button class="changelog-row" type="button" data-key="table-1"/);
  assert.equal((html.match(/<div class="table-line">/g) || []).length, 2);
  for (const key of ['artist', 'song']) {
    run(`state.table.key = '${key}'; state.table.columns = ['${key}_id']; state.rows = [{ ${key}_id: 5, preview_audio: 'x' }]`);
    assert.match(run('renderTableDataTable()'), new RegExp(`data-table-play="5" title="Play preview of ${key} 5"`), 'Untitled rows are named by table and ID');
  }
  run("state.table.key = 'entry'; state.table.columns = ['entry_id']; state.rows = [{ entry_id: 3, preview_audio: 'x' }]");
  const entries = run('renderTableDataTable()');
  assert.ok(!entries.includes('table-line') && !entries.includes('has-preview'), 'Other tables are unchanged');
});

test('Table row previews play one at a time with ring progress and stop the other players', () => {
  FakeAudio.created = [];
  const run = renderer({ Audio: FakeAudio });
  run('var stopped = []; stopDetailAudio = () => stopped.push("detail"); stopPreviewAudio = () => stopped.push("edit"); var stopGalleryAudio = () => stopped.push("gallery");');
  const context = run('this');
  context.a = fakeButton(); context.b = fakeButton();
  run("toggleListAudio(a, 'https://a.test/1.m4a', 'Album')");
  assert.deepEqual(JSON.parse(run('JSON.stringify(stopped)')), ['gallery', 'detail', 'edit']);
  assert.equal(context.a.attributes['aria-label'], 'Pause preview of Album');
  FakeAudio.created[0].currentTime = 10; FakeAudio.created[0].emit('timeupdate');
  assert.equal(context.a.props['--progress'], '25');
  run("toggleListAudio(a, 'https://a.test/1.m4a', 'Album')");
  assert.equal(context.a.attributes['aria-label'], 'Resume preview of Album');
  assert.ok(context.a.classes.has('is-active'), 'Paused keeps the ring');
  run("toggleListAudio(b, 'https://a.test/2.m4a', 'Song')");
  assert.ok(FakeAudio.created[0].paused);
  assert.equal(context.a.props['--progress'], '0');
  assert.ok(!context.a.classes.has('is-active'));
  run('stopSectionAudio()');
  assert.ok(FakeAudio.created[1].paused, 'The Gallery, detail and edit players stop it');
  assert.equal(run('listAudioPlayer'), null);
});

test('Detail, linked-song and Stats players use the ring button; the edit audio field keeps its plain button', () => {
  FakeAudio.created = [];
  const run = renderer({ Audio: FakeAudio });
  assert.match(run("renderDetailAudioPlayer('https://a.test/d.m4a')"), /<div class="detail-audio-player" data-detail-audio-player data-audio-url="https:\/\/a.test\/d.m4a">\s*<button type="button" class="gallery-play detail-audio-button" data-detail-audio-toggle title="Play audio" aria-label="Play audio" style="--progress: 0"><svg class="gallery-play-ring"/);
  assert.match(run("renderLinkedSongAudio('https://a.test/s.m4a')"), /<span class="detail-song-audio" data-detail-audio-player data-audio-url="[^"]+"><button type="button" class="gallery-play detail-audio-button is-medium" data-detail-audio-toggle /);
  const edit = run("renderAudioInput('https://a.test/e.m4a', 'data-audio', 'Audio')");
  assert.match(edit, /class="preview-icon-btn [^"]*" type="button" data-preview-audio-toggle/);
  assert.ok(!edit.includes('gallery-play'), 'The edit panel button next to BPM is unchanged');

  const range = { max: '100', value: '0', style: { setProperty() {} } };
  const player = { dataset: { audioUrl: 'https://a.test/d.m4a' }, querySelector: (selector) => (selector === '[data-detail-audio-range]' ? range : null) };
  const context = run('this');
  context.button = fakeButton(player);
  run('toggleDetailAudio(button)');
  assert.equal(context.button.attributes['aria-label'], 'Pause audio');
  FakeAudio.created[0].currentTime = 30; FakeAudio.created[0].emit('timeupdate');
  assert.equal(context.button.props['--progress'], '75', 'The ring follows playback');
  run('toggleDetailAudio(button)');
  assert.equal(context.button.attributes['aria-label'], 'Resume audio');
  assert.ok(context.button.classes.has('is-active') && !context.button.classes.has('playing'));
  run('stopDetailAudio()');
  assert.equal(context.button.attributes['aria-label'], 'Play audio');
  assert.equal(context.button.props['--progress'], '0');
});

test('Album, Artist and Song lists add one preview track per row of the page', { skip: !process.env.PORTAL_TEST_DB }, async () => {
  const fixture = await require('./database-fixture').createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const list = async (resource, params = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/${resource}?${new URLSearchParams({ pageSize: '50', ...params })}`);
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  };
  const previews = (data) => Object.fromEntries(data.rows.map((row) => [row.id, row.preview_audio]));
  try {
    // Song 1 has a blank preview; song 2 is released before song 3.
    await fixture.pool.query(`UPDATE songs SET audio = '  ' WHERE song_id = 1;
      UPDATE songs SET audio = ' https://a.test/2.m4a ', release_date = '2001-01-01' WHERE song_id = 2;
      UPDATE songs SET audio = 'https://a.test/3.m4a', release_date = '2005-01-01' WHERE song_id = 3;
      INSERT INTO album_tracks VALUES(1,2,2,1),(1,3,1,2);`);
    const songs = previews(await list('songs'));
    assert.equal(songs[1], null);
    assert.equal(songs[2], 'https://a.test/2.m4a', 'Trimmed');
    assert.equal(songs[3], 'https://a.test/3.m4a');
    // Album 1: disc 1 track 1 is song 1 (blank), so its first preview is disc 1 track 2 (song 3), before disc 2.
    assert.equal(previews(await list('albums'))[1], 'https://a.test/3.m4a');
    // Artists 1-3 all credit songs 1 and 2; the earliest release with audio wins.
    assert.deepEqual(Object.values(previews(await list('artists'))), ['https://a.test/2.m4a', 'https://a.test/2.m4a', 'https://a.test/2.m4a']);
    // Only the shown page is looked up, and it still lines up with its rows.
    const page = await list('songs', { pageSize: '1', page: '3', sort: JSON.stringify([{ field: 'id', direction: 'asc' }]) });
    assert.deepEqual(page.rows.map((row) => [row.id, row.preview_audio]), [[3, 'https://a.test/3.m4a']]);
    assert.equal((await fixture.pool.query('SELECT count(*)::int AS n FROM change_log')).rows[0].n, 0, 'Read-only');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await database.close(); await fixture.dispose();
  }
});

test('Album and Artist rows continue with the rest of their tracks in order, then stop', async () => {
  FakeAudio.created = [];
  const run = renderer({ Audio: FakeAudio });
  run('stopDetailAudio = () => {}; stopPreviewAudio = () => {};');
  const context = run('this');
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  context.a = fakeButton();
  let resolveQueue;
  context.loadQueue = () => new Promise((resolve) => { resolveQueue = resolve; });
  run("toggleListAudio(a, 'https://a.test/1.m4a', 'Album', { loadQueue })");
  assert.equal(FakeAudio.created[0].src, 'https://a.test/1.m4a', 'The first preview starts before the queue arrives');
  assert.equal(context.a.attributes['aria-label'], 'Pause preview of Album');
  await flush(); // the queue is requested on the next tick
  resolveQueue([{ songId: 1, title: 'One', audio: 'https://a.test/1.m4a' }, { songId: 2, title: 'Two', audio: 'https://a.test/2.m4a' }, { songId: 3, title: '', audio: 'https://a.test/3.m4a' }, { songId: 4, title: 'Four', audio: 'https://a.test/4.m4a' }]);
  await flush();
  assert.equal(context.a.attributes['aria-label'], 'Pause preview of Album (1 of 4: One)');
  FakeAudio.created[0].currentTime = 20; FakeAudio.created[0].emit('timeupdate');
  assert.equal(context.a.props['--progress'], '50');
  FakeAudio.created[0].emit('ended');
  await flush();
  assert.equal(FakeAudio.created[1].src, 'https://a.test/2.m4a');
  assert.equal(context.a.props['--progress'], '0', 'The ring restarts for each track');
  assert.equal(context.a.attributes['aria-label'], 'Pause preview of Album (2 of 4: Two)');
  run("toggleListAudio(a, 'https://a.test/1.m4a', 'Album', { loadQueue })");
  assert.equal(context.a.attributes['aria-label'], 'Resume preview of Album (2 of 4: Two)', 'Pause keeps the place in the queue');
  run("toggleListAudio(a, 'https://a.test/1.m4a', 'Album', { loadQueue })");
  assert.equal(FakeAudio.created.length, 2, 'Resume does not reload');
  // A broken track is skipped; a late event from it changes nothing.
  FakeAudio.created[1].emit('ended');
  await flush();
  FakeAudio.created[2].emit('error');
  await flush();
  FakeAudio.created[2].emit('ended');
  await flush();
  assert.equal(FakeAudio.created.length, 4);
  assert.equal(context.a.attributes['aria-label'], 'Pause preview of Album (4 of 4: Four)');
  // The queue ends after its last track; it never loops.
  FakeAudio.created[3].emit('ended');
  await flush();
  assert.equal(run('listAudioPlayer'), null);
  assert.equal(context.a.attributes['aria-label'], 'Play preview of Album');
  assert.equal(FakeAudio.created.length, 4);
});

test('A row queue that fails to load, or does not include the first preview, still ends cleanly', async () => {
  FakeAudio.created = [];
  const run = renderer({ Audio: FakeAudio });
  run('stopDetailAudio = () => {}; stopPreviewAudio = () => {};');
  const context = run('this');
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  context.a = fakeButton(); context.b = fakeButton();
  context.failing = () => Promise.reject(new Error('offline'));
  run("toggleListAudio(a, 'https://a.test/1.m4a', 'Artist', { loadQueue: failing })");
  FakeAudio.created[0].emit('ended');
  await flush();
  assert.equal(run('listAudioPlayer'), null, 'Without a queue the first preview is the only one');
  context.other = async () => [{ songId: 8, title: 'Eight', audio: 'https://a.test/8.m4a' }];
  run("toggleListAudio(b, 'https://a.test/old.m4a', 'Artist', { loadQueue: other })");
  await flush();
  FakeAudio.created[1].emit('ended');
  await flush();
  assert.equal(FakeAudio.created[2].src, 'https://a.test/8.m4a', 'Plays the queue from its start');
  // Another row takes over while the queue is pending: the old row stays stopped.
  context.slow = () => new Promise(() => {});
  run("toggleListAudio(a, 'https://a.test/1.m4a', 'Artist', { loadQueue: slow })");
  assert.ok(FakeAudio.created[2].paused);
  assert.equal(context.b.attributes['aria-label'], 'Play preview of Artist');
});

test('Album and Artist preview queues follow track order and release date, once per song', { skip: !process.env.PORTAL_TEST_DB }, async () => {
  const fixture = await require('./database-fixture').createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const get = async (url) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${url}`);
    return { status: response.status, data: await response.json() };
  };
  const ids = (result) => result.data.tracks.map((track) => track.songId);
  try {
    await fixture.pool.query(`UPDATE songs SET audio = 'https://a.test/' || song_id || '.m4a';
      UPDATE songs SET audio = ' ' WHERE song_id = 1;
      UPDATE songs SET release_date = '2005-01-01' WHERE song_id = 2;
      UPDATE songs SET release_date = '2001-01-01' WHERE song_id = 3;
      INSERT INTO album_tracks VALUES(1,4,2,1),(1,3,1,3),(1,2,1,2),(1,3,2,2);`);
    const album = await get('/albums/1/previews');
    assert.equal(album.status, 200, JSON.stringify(album.data));
    assert.deepEqual(ids(album), [2, 3, 4], 'Disc and track order; song 1 has no preview; song 3 plays once');
    assert.deepEqual(album.data.tracks[0], { songId: 2, title: 'Song 2', audio: 'https://a.test/2.m4a' });
    // The table row's preview_audio is the queue's first track.
    const row = (await get('/albums?pageSize=50')).data.rows.find((item) => item.id === 1);
    assert.equal(row.preview_audio, album.data.tracks[0].audio);
    assert.deepEqual(ids(await get('/artists/1/previews')), [3, 2], 'Release date order');
    assert.deepEqual((await get('/artists/999/previews')).data, { id: 999, total: 0, tracks: [] });
    assert.equal((await get('/albums/x/previews')).status, 400);
    assert.equal((await fixture.pool.query('SELECT count(*)::int AS n FROM change_log')).rows[0].n, 0, 'Read-only');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await database.close(); await fixture.dispose();
  }
});
