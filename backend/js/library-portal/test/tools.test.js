const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { entryArtistClues, entryAudio, uniqueNameIndex, groupEntriesByArtist, parseMatch, nameKey } = require('../src/tools');

function renderer() {
  const context = vm.createContext({ URLSearchParams, setTimeout, clearTimeout, PortalModel: require('../public/js/portal-model'), PortalGallery: require('../public/js/gallery-model'), PortalEnums: require('../src/enums.json') });
  vm.runInContext('var portalPreferences = { views: {} }; var portalSaved = 0; function portalSave() { portalSaved++; }', context);
  for (const file of ['js/app-config.js', 'js/api-client.js', 'app.js', 'js/tools-ui.js']) {
    let source = fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
    if (file === 'app.js') source = source.slice(0, source.indexOf("$('login-form').addEventListener('submit', handleLogin);"));
    vm.runInContext(source, context, { filename: file });
  }
  return (source) => vm.runInContext(source, context);
}

test('Entry metadata clues: Apple Music song artists, iTunes codes and labels, and the comma-joined artist text', () => {
  // Apple Music export: only artists credited on the song count; artists[] may also list album artists or performers.
  assert.deepEqual(entryArtistClues({ source_type: 1, raw_artist: 'APEK, MAXR', song_artist_ids: ['11', '12'],
    artists: [{ id: '11', title: { en: 'APEK', ja: 'エイペック' } }, { id: '12', title: { en: 'MAXR' } }, { id: '99', title: { en: 'Album Only' } }] }),
  { ids: ['11', '12'], names: ['APEK', 'エイペック', 'MAXR', 'APEK, MAXR'] });
  // Without song artist IDs, every listed artist is a clue.
  assert.deepEqual(entryArtistClues({ source_type: 1, raw_artist: '', song_artist_ids: null, artists: [{ id: 5, title: 'Plain' }] }), { ids: ['5'], names: ['Plain'] });
  // iTunes export: codes beside labels; '0' is a placeholder, not a code.
  assert.deepEqual(entryArtistClues({ source_type: 2, raw_artist: 'Alan Walker, Jesper Borgen', itunes_ids: ['1062085272', '0'], itunes_labels: ['Alan Walker', 'Jesper Borgen'], primary_2512: 'ignored' }),
    { ids: ['1062085272'], names: ['Alan Walker', 'Jesper Borgen', 'Alan Walker, Jesper Borgen'] });
  // No labels: the primary artist text names the artist.
  assert.deepEqual(entryArtistClues({ source_type: 2, raw_artist: '10cm', itunes_ids: [], itunes_labels: [], primary_2512: '10cm', primary_2504: ' 10cm ' }), { ids: [], names: ['10cm'] });
  // "&" belongs to names like Simon & Garfunkel, so only commas split the artist text.
  assert.deepEqual(entryArtistClues({ source_type: 1, raw_artist: 'Simon & Garfunkel', song_artist_ids: [] }).names, ['Simon & Garfunkel']);
  assert.deepEqual(entryArtistClues({ source_type: 1, raw_artist: null, song_artist_ids: 'not a list', artists: 'bad' }), { ids: ['not a list'], names: [] });
});

test('An Apple Music entry previews from songs[0].audio; iTunes entries and non-web links do not', () => {
  const url = 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/9a/f0/74/mzaf_1.plus.aac.ep.m4a';
  assert.equal(entryAudio({ source_type: 1, song_audio: ` ${url} ` }), url, 'Trimmed');
  assert.equal(entryAudio({ source_type: '1', song_audio: 'HTTP://example.test/a.m4a' }), 'HTTP://example.test/a.m4a');
  assert.equal(entryAudio({ source_type: 2, song_audio: url }), null, 'iTunes exports have no preview link');
  for (const value of [null, undefined, '', '   ', 'javascript:alert(1)', 'data:audio/wav;base64,AA', '/relative.m4a', 42]) assert.equal(entryAudio({ source_type: 1, song_audio: value }), null, String(value));
});

test('Names match case-insensitively, and a name shared by two artists matches neither', () => {
  assert.equal(nameKey('  Ｒoy   KNOX '), 'roy knox', 'NFKC, spaces and case');
  const index = uniqueNameIndex([{ artist_id: 1, name: 'Roy Knox' }, { artist_id: 1, name: 'roy knox' }, { artist_id: 2, name: 'Shared' }, { artist_id: 3, name: 'SHARED' }, { artist_id: 4, name: '' }]);
  assert.deepEqual([...index], [['roy knox', 1]]);
});

test('Entries group under each artist: mapped entries by their song only, others by authority or name; artists by entry count', () => {
  const entries = [
    { entry_id: 3, raw_title: 'Three', raw_artist: 'Roy Knox', raw_album: 'X', source_type: 2, itunes_ids: ['900'], itunes_labels: ['Roy Knox'], song_audio: 'https://example.test/itunes.m4a' },
    { entry_id: 1, raw_title: 'One', raw_artist: 'Roy Knox', raw_album: 'X', source_type: 1, song_artist_ids: [], song_audio: 'https://example.test/raw1.m4a' },
    { entry_id: 2, raw_title: 'Two', raw_artist: 'Nobody', raw_album: 'Y', source_type: 1, song_artist_ids: [] },
    { entry_id: 4, raw_title: 'Four', raw_artist: 'Roy Knox', raw_album: 'Z', source_type: 1, song_artist_ids: [] },
    { entry_id: 5, raw_title: 'Five', raw_artist: 'Shared, Other', raw_album: 'Z', source_type: 1, song_artist_ids: [], song_audio: ' https://example.test/raw5.m4a ' }
  ];
  // Entry 1 maps to a song by artist 2; entry 4 maps to a song with no artists, so its "Roy Knox" text is not used.
  const linked = new Map([[1, [{ artist_id: 2, song_id: 10 }]], [4, []]]);
  const run = (match) => groupEntriesByArtist({ entries, linked, authorities: new Map([['900', 1]]), names: new Map([['roy knox', 1], ['other', 2]]),
    artists: new Map([[1, { title: 'Roy Knox', artwork: null }], [2, { title: 'Other', artwork: 'a.jpg' }]]),
    songs: new Map([[10, { artists: ['Other', 'Guest'], albums: ['Real Album', 'Best Of'], authorities: [{ authority: 1, code: '555' }], audio: 'https://example.test/10.m4a' }]]),
    entryGroups: new Map([[1, [4, 9]], [3, [12]]]), match });
  const { artists, matchedUnmapped } = run(['authority', 'name']);
  assert.deepEqual(artists.map((a) => [a.id, a.total, a.unmapped, a.entries.map((e) => e.id)]), [[2, 2, 1, [1, 5]], [1, 1, 1, [3]]], 'Ties by total go to more unmapped, then title');
  assert.equal(matchedUnmapped, 2, 'Entries 3 and 5; entry 2 matches nothing and entry 4 is mapped');
  const three = artists[1].entries[0];
  assert.deepEqual(three, { id: 3, title: 'Three', artist: 'Roy Knox', album: 'X', source_type: 2, group_ids: [12], mapped: false, song_id: null, authorities: [], audio: null, via: ['authority', 'name'] }, 'Unmapped iTunes: the imported text and no preview');
  assert.equal(artists[0].entries[1].audio, 'https://example.test/raw5.m4a', 'Unmapped Apple Music: its own preview link');
  // Mapped: the song's artists and albums replace the imported text ("Roy Knox" / "X"); the title stays the entry's.
  assert.deepEqual(artists[0].entries[0], { id: 1, title: 'One', artist: 'Other, Guest', album: 'Real Album, Best Of', source_type: 1, group_ids: [4, 9], mapped: true, song_id: 10, authorities: [{ authority: 1, code: '555' }], audio: 'https://example.test/10.m4a', via: ['song'] }, 'Mapped: the song preview, not the export link');
  const bare = groupEntriesByArtist({ entries: [entries[1]], linked: new Map([[1, [{ artist_id: 2, song_id: 11 }]]]), authorities: new Map(), names: new Map(), artists: new Map(),
    songs: new Map([[11, { artists: ['Other'], albums: [], authorities: [] }]]) }).artists[0].entries[0];
  assert.deepEqual(bare.group_ids, [], 'An entry in no group');
  assert.deepEqual([bare.artist, bare.album, bare.audio], ['Other', null, null], 'A song in no album shows no album, not the imported one; a song without a preview does not fall back to the export link');
  assert.equal(artists[0].artwork, 'a.jpg');
  // Each match can be turned off; mapped entries never depend on it.
  assert.deepEqual(run(['authority']).artists.map((a) => [a.id, a.entries.map((e) => [e.id, e.via.join('+')])]), [[1, [[3, 'authority']]], [2, [[1, 'song']]]]);
  assert.deepEqual(run([]).artists.map((a) => [a.id, a.total]), [[2, 1]]);
  assert.equal(run([]).matchedUnmapped, 0);
});

test('Tool match option accepts only known matches', () => {
  assert.deepEqual(parseMatch(undefined), ['authority', 'name']);
  assert.deepEqual(parseMatch('name, authority'), ['authority', 'name'], 'Canonical order');
  assert.deepEqual(parseMatch(''), []);
  assert.throws(() => parseMatch('name,foo'), (error) => error.status === 400 && /Unknown match: foo/.test(error.message));
  assert.throws(() => parseMatch(['name']), (error) => error.status === 400);
});

const result = {
  match: ['authority', 'name'],
  summary: { entries: 6, mapped: 2, unmapped: 4, matchedUnmapped: 3, artists: 2 },
  artists: [
    { id: 7, title: '<b>Loud</b>', artwork: null, total: 3, unmapped: 2, entries: [
      { id: 2, title: 'Mapped', artist: 'Loud', album: 'A', source_type: 1, group_ids: [31], mapped: true, song_id: 5, via: ['song'], audio: 'https://example.test/5.m4a',
        authorities: [{ authority: 1, code: '1440' }, { authority: 3, code: 'sp1' }, { authority: 4, code: 'band/track' }, { authority: 5, code: 'yt1' }, { authority: 7, code: '五月天/派對動物' }, { authority: 6, code: 'discogs' }, { authority: 3, code: 'sp2"<' }] },
      { id: 4, title: 'By ID', artist: 'Loud', album: 'A', source_type: 1, group_ids: [], mapped: false, song_id: null, via: ['authority', 'name'], audio: 'https://example.test/raw4.m4a' },
      { id: 9, title: '<i>x</i>', artist: 'Loud, Quiet', album: null, source_type: 1, group_ids: [40, 41], mapped: false, song_id: null, via: ['name'] }] },
    { id: 8, title: 'Quiet', artwork: null, total: 1, unmapped: 0, entries: [{ id: 1, title: 'M', artist: 'Quiet', album: 'B', source_type: 1, mapped: true, song_id: 6, via: ['song'], audio: null }] }
  ]
};

test('Tools page: options on top, results below, artists collapsed in the order given, unmapped entries highlighted', () => {
  const run = renderer();
  const empty = run('portalToolsHtml()');
  assert.match(empty, /^<div class="tools"><section class="tools-panel"[^]*<\/section><section class="tools-results"/, 'Options first, results after');
  assert.match(empty, /data-tools-pick="entry-artists" aria-pressed="true">Entries by artist</);
  assert.match(empty, /<legend>Match unmapped entries by<\/legend>[^]*data-tools-match="authority" aria-labelledby="tools-match-authority" aria-describedby="tools-match-authority-hint" checked[^]*data-tools-match="name"[^>]* checked/);
  assert.match(empty, /id="tools-match-authority">Apple Music artist ID<\/span><span class="tools-check-hint" id="tools-match-authority-hint">/, 'Each checkbox is named by its label and described by its hint');
  assert.match(empty, /<button type="button" class="primary-btn" data-tools-run >Run<\/button>/);
  assert.match(empty, /Choose the options above and select Run\./);
  assert.match(run('portalToolsHtml(portalToolsPrefs(), true)'), /data-tools-run disabled>Running…</);

  run(`portalToolsResult = { tool: 'entry-artists', data: ${JSON.stringify(result)}, ranAt: '2026-12-07 22:00:00' }`);
  const html = run('portalToolsHtml()');
  assert.match(html, /2 artists across 6 entries: 2 mapped, 3 of 4 unmapped entries matched by apple music id or name\. Artists are sorted by entry count\./);
  assert.deepEqual([...html.matchAll(/data-tools-artist="(\d+)"/g)].map((m) => m[1]), ['7', '8'], 'Server order (entry count, descending)');
  assert.ok(!/<details[^>]*\bopen\b/.test(html), 'Collapsed by default');
  assert.match(html, /<span class="tools-artist-name">&lt;b&gt;Loud&lt;\/b&gt;<\/span><span class="tools-artist-counts"><span class="tools-artist-total">3 entries<\/span><span class="tools-unmapped-count">2 unmapped<\/span>/);
  assert.match(html, /<span class="tools-artist-total">1 entry<\/span><\/span>/, 'No unmapped badge when every entry is mapped');
  assert.ok(!html.includes('<table'), 'Entries render on first expand only');

  const rows = run(`portalToolsEntriesHtml(${JSON.stringify(result.artists[0])})`);
  assert.deepEqual([...rows.matchAll(/data-tools-entry="(\d+)"/g)].map((m) => m[1]), ['2', '4', '9']);
  assert.match(rows, /<tr class=""><td class="tools-play-cell"><button type="button" class="gallery-play tools-play is-small" data-tools-play="2" title="Play preview of Mapped" aria-label="Play preview of Mapped" style="--progress: 0">[^]*?<\/button><\/td><td><button type="button" class="tools-link" data-tools-entry="2" aria-label="Open entry 2">2<\/button><\/td><td><button type="button" class="tools-link" data-tools-group="31" aria-label="Open entry group 31">31<\/button><\/td><td>Mapped<\/td><td>Loud<\/td><td>A<\/td><td>Apple Music<\/td><td>Mapped song<\/td><td><span class="tools-auth">/);
  assert.match(rows, /<tr class="is-unmapped">[^]*?<td>Apple Music<\/td><td><span class="visually-hidden">Unmapped: <\/span>Apple Music ID, Name<\/td><td><\/td><\/tr>/, 'Unmapped rows have no authority links; the highlight shows the state, with hidden text for screen readers');
  assert.ok(!rows.includes('tools-tag'), 'No Unmapped chip');
  // Group IDs link like entry IDs: several groups are listed in order, none shows a dash.
  assert.deepEqual([...rows.matchAll(/data-tools-group="(\d+)"/g)].map((m) => m[1]), ['31', '40', '41']);
  assert.match(rows, /aria-label="Open entry 4">4<\/button><\/td><td>-<\/td>/);
  assert.match(rows, /aria-label="Open entry group 40">40<\/button>, <button type="button" class="tools-link" data-tools-group="41"/);
  assert.equal(run("portalToolsGroupsHtml([0, -1, 'x', null])"), '-', 'Only positive whole IDs');
  assert.match(rows, /<th scope="col">Match<\/th><th scope="col">Authorities<\/th>/);
  assert.match(rows, /<thead><tr><th scope="col" class="tools-play-cell"><span class="visually-hidden">Preview<\/span><\/th><th scope="col">Entry ID<\/th><th scope="col">Group ID<\/th><th scope="col">Title<\/th>/);
  // Rows with a preview (the mapped song's, or an unmapped Apple Music entry's own) get a button; the rest keep an empty cell.
  assert.deepEqual([...rows.matchAll(/data-tools-play="(\d+)"/g)].map((m) => m[1]), ['2', '4']);
  assert.ok(rows.includes('<tr class="is-unmapped"><td class="tools-play-cell"><button type="button" class="gallery-play tools-play is-small" data-tools-play="4" title="Play preview of By ID"'));
  assert.equal((rows.match(/<td class="tools-play-cell"><\/td>/g) || []).length, 1);
  assert.match(run(`portalToolsEntriesHtml(${JSON.stringify(result.artists[1])})`), /<tr class=""><td class="tools-play-cell"><\/td><td><button[^>]*data-tools-entry="1"/, 'Mapped without a preview: empty cell');
  assert.equal(run("portalToolsPlayButton({ id: 3, title: '', mapped: true, audio: 'u\"<' })").match(/aria-label="([^"]+)"/)[1], 'Play preview of entry 3');
  // One button per link, in authority order; the URL comes from the detail panel's builder. Discogs is not a song link here.
  const links = [...rows.matchAll(/<a class="tools-auth-link" href="([^"]+)" target="_blank" rel="noopener noreferrer" aria-label="Open on ([^"]+)" title="[^"]+">/g)].map((m) => [m[2], m[1]]);
  assert.deepEqual(links, [
    ['Apple Music: 1440', 'https://music.apple.com/us/song/1440'],
    ['Spotify: sp1', 'https://open.spotify.com/track/sp1'],
    ['SoundCloud: band/track', 'https://soundcloud.com/band/track'],
    ['YouTube Music: yt1', 'https://music.youtube.com/watch?v=yt1'],
    ['Rate Your Music: 五月天/派對動物', 'https://rateyourmusic.com/song/%E4%BA%94%E6%9C%88%E5%A4%A9/%E6%B4%BE%E5%B0%8D%E5%8B%95%E7%89%A9'],
    ['Spotify: sp2&quot;&lt;', 'https://open.spotify.com/track/sp2%22%3C']
  ]);
  assert.equal(run('portalToolsAuthoritiesHtml([])'), '');
  assert.equal(run("portalToolsAuthoritiesHtml([{ authority: 0, code: 'ISRC1' }])"), '', 'No button without a link');
  assert.match(rows, /<td>&lt;i&gt;x&lt;\/i&gt;<\/td><td>Loud, Quiet<\/td><td>-<\/td>/);
  assert.match(rows, /data-tools-open-artist="7">Open artist/);
});

test('Tools filters and saved choices', () => {
  const run = renderer();
  assert.deepEqual(JSON.parse(run('JSON.stringify(portalToolsPrefs())')), { tool: 'entry-artists', match: ['authority', 'name'], unmappedOnly: false, filter: '' });
  run("portalPreferences.views.tools = { tool: 'gone', match: ['name', 'bogus'], unmappedOnly: 'yes', filter: 5 }");
  assert.deepEqual(JSON.parse(run('JSON.stringify(portalToolsPrefs())')), { tool: 'entry-artists', match: ['name'], unmappedOnly: false, filter: '' }, 'Unknown values fall back');
  run("portalToolsSavePrefs({ match: [] })");
  assert.deepEqual(JSON.parse(run('JSON.stringify(portalPreferences.views.tools.match)')), []);
  assert.equal(run('portalSaved'), 1);
  const visible = (prefs) => JSON.parse(run(`JSON.stringify(portalToolsVisible(${JSON.stringify(result)}, ${JSON.stringify(prefs)}).map((a) => a.id))`));
  assert.deepEqual(visible({ unmappedOnly: true, filter: '' }), [7]);
  assert.deepEqual(visible({ unmappedOnly: false, filter: ' QUI ' }), [8], 'Case-insensitive, trimmed');
  assert.match(run(`portalToolsArtistsHtml(${JSON.stringify(result)}, { unmappedOnly: true, filter: 'quiet' })`), /No artists match these filters\./);
});

test('Tools sits under Stats, restores as a view and hides the details panel', () => {
  const PortalModel = require('../public/js/portal-model');
  assert.equal(PortalModel.restore({ version: '1.3', view: 'tools' }).view, 'tools');
  const ui = fs.readFileSync(path.join(__dirname, '../public/js/portal-ui.js'), 'utf8');
  assert.match(ui, /item\('stats', 'Stats'\)\}\$\{item\('tools', 'Tools'\)\}\$\{item\('settings', 'Settings'\)\}/);
  assert.match(ui, /\$\('app-view'\)\.classList\.toggle\('no-detail', tools\)/);
  assert.match(ui, /if \(tools\) return portalLoadTools\(request\);/);
  const css = fs.readFileSync(path.join(__dirname, '../public/portal.css'), 'utf8');
  // Desktop only: the phone layout already stacks the panel and shows it only for a selected record.
  const desktop = css.slice(css.indexOf('@media (min-width: 761px) {'), css.indexOf('#results.tools-view'));
  assert.ok(desktop.includes('.layout.no-detail { grid-template-columns: 72px minmax(400px, 1fr); }'), 'Two columns: navigation and content');
  assert.ok(desktop.includes('.layout.no-detail.nav-expanded { grid-template-columns: 230px minmax(400px, 1fr); }'));
  assert.ok(desktop.includes('.layout.no-detail .metadata-panel { display: none; }'));
  assert.ok(desktop.includes('@media (min-width: 761px) and (max-width: 1050px)'), 'The narrower desktop sizes keep two columns too');
  assert.match(fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8'), /<script src="js\/stats-ui\.js"><\/script><script src="js\/tools-ui\.js"><\/script>/);
});

test('Entries by artist API matches the fixture read-only', { skip: !process.env.PORTAL_TEST_DB }, async () => {
  const fixture = await require('./database-fixture').createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const get = async (params = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/tools/entry-artists?${new URLSearchParams(params)}`);
    return { status: response.status, data: await response.json() };
  };
  try {
    // Fixture: artists 1 "A" (alias "Alias A"), 2 "C", 3 "B"; entries 1–4 say "A"; entry 2 is mapped (CONFIRMED) to song 2 by artists 3, 1, 2.
    await fixture.pool.query(`INSERT INTO sources(export_date,import_date,source_file,source_type) VALUES('2024-02-01','2024-02-02','legacy.csv',2);
      INSERT INTO artist_authorities(artist_id,authority,authority_code) VALUES (2,1,'9001'),(3,3,'9001');
      INSERT INTO artist_titles(artist_id,locale,title,normalized_title,fallback) VALUES (3,2,'Shared','shared',false);
      INSERT INTO artist_alias VALUES (2,'Shared','shared');
      INSERT INTO entries(source_id,source_item_id,normalized_album,normalized_artist,normalized_title,raw_album,raw_artist,raw_duration,raw_json,raw_title) VALUES
        (2,5,'x','nobody','five','X','Nobody',1,'{"artist":["9001","0"],"artist_label":["Nobody"],"artist_primary 2512":"Nobody","songs":[{"audio":"https://example.test/itunes5.m4a"}]}','Five'),
        (1,6,'x','someone','six','X','Someone',1,'{"songs":[{"artistID":["404"]}],"artists":[{"id":"404","title":{"en":"Unknown"}},{"id":"77","title":{"en":"B"}}]}','Six'),
        (1,7,'x','alias a, ghost','seven','X','Alias A, Ghost',1,'{"songs":[{"audio":" https://example.test/raw7.m4a "}]}','Seven'),
        (1,8,'x','shared','eight','X','Shared',1,'{}','Eight'),
        (1,9,'x','a','nine','X','A',1,'{}','Nine');
      INSERT INTO entry_mapping(entry_id,song_id,confidence,match_method,status) VALUES (9,4,1,3,1),(5,5,1,3,0);
      -- Song 2 (entry 2's mapped song): two albums and authorities; ISRC and Discogs are not link buttons.
      INSERT INTO albums(album_type,disc_count) VALUES (2,1);
      INSERT INTO album_titles(album_id,locale,title,normalized_title,fallback) VALUES (2,1,'Second Album','second album',true);
      INSERT INTO album_tracks VALUES (1,2,1,2),(2,2,1,1);
      INSERT INTO song_authorities(song_id,authority,authority_code) VALUES (2,7,'s/a/b'),(2,0,'ISRC1'),(2,3,'sp2'),(2,6,'d1'),(2,1,'111');
      -- Song 2 has a preview (stored with spaces); song 1 and song 4 (mapped from entry 9) do not, and blank counts as none.
      UPDATE songs SET audio = '  https://example.test/2.m4a ' WHERE song_id = 2;
      UPDATE songs SET audio = '   ' WHERE song_id = 4;
      UPDATE songs SET audio = 'https://example.test/1.m4a' WHERE song_id = 1;
      INSERT INTO entry_group(status,details) VALUES (0,'{}');
      INSERT INTO entry_group_entries(group_id,entry_id) VALUES (4,1);`);
    const before = (await fixture.pool.query('SELECT count(*)::int AS n FROM change_log')).rows[0].n;
    const { status, data } = await get();
    assert.equal(status, 200, JSON.stringify(data));
    const shape = (artists) => artists.map((a) => [a.id, a.title, a.total, a.unmapped, a.entries.map((e) => [e.id, e.mapped, e.via.join('+')])]);
    assert.deepEqual(shape(data.artists), [
      // Artist 1: entry 2 by its song; 1, 3, 4 by the name "A"; 7 by the alias in "Alias A, Ghost". Entry 9 says "A" but is mapped to a song without artists.
      [1, 'A', 5, 4, [[1, false, 'name'], [2, true, 'song'], [3, false, 'name'], [4, false, 'name'], [7, false, 'name']]],
      // Artist 2: entry 2 by its song; entry 5 by Apple Music code 9001 (the Spotify 9001 of artist 3 does not count; its pending mapping does not make it mapped).
      [2, 'C', 2, 1, [[2, true, 'song'], [5, false, 'authority']]],
      [3, 'B', 1, 0, [[2, true, 'song']]]
    ]);
    // Entry 6 lists "B" only as a non-song artist; entry 8's "Shared" fits artists 2 and 3, so neither.
    assert.deepEqual(data.summary, { entries: 9, mapped: 2, unmapped: 7, matchedUnmapped: 5, artists: 3 });
    assert.deepEqual(data.match, ['authority', 'name']);
    // The mapped entry shows its song's artists (credit order B, A, C) and albums instead of the imported "A" / "Test Album".
    assert.deepEqual(data.artists[0].entries[1], { id: 2, title: 'Song 2', artist: 'B, A, C', album: 'Second Album, Test Album', source_type: 1, group_ids: [2], mapped: true, song_id: 2,
      authorities: [{ authority: 1, code: '111' }, { authority: 3, code: 'sp2' }, { authority: 7, code: 's/a/b' }], audio: 'https://example.test/2.m4a', via: ['song'] });
    // Fixture groups: 1 has entry 1, 2 has entry 2, 3 has entry 3; group 4 also holds entry 1. Entries 4 and 7 are in none.
    assert.deepEqual(data.artists[0].entries.map((e) => [e.id, e.group_ids]), [[1, [1, 4]], [2, [2]], [3, [3]], [4, []], [7, []]]);
    assert.equal(data.artists[0].entries[0].audio, null, 'An unmapped entry without a preview link has none, even when a song with one exists');
    assert.equal(data.artists[0].entries[4].audio, 'https://example.test/raw7.m4a', 'Unmapped Apple Music entry 7: songs[0].audio, trimmed');
    assert.equal(data.artists[1].entries[1].audio, null, 'Unmapped iTunes entry 5: its songs[0].audio is not used');
    assert.deepEqual(data.artists[0].entries[0].authorities, [], 'Unmapped entries carry no authorities');
    assert.equal(data.artists[0].entries[0].album, 'Test Album', 'Unmapped entries keep the imported album');
    assert.deepEqual(shape((await get({ match: 'authority' })).data.artists).map(([id, , total]) => [id, total]), [[2, 2], [1, 1], [3, 1]]);
    assert.equal((await get({ match: '' })).data.summary.matchedUnmapped, 0);
    const bad = await get({ match: 'guess' });
    assert.equal(bad.status, 400);
    assert.match(bad.data.message, /Unknown match: guess/);
    const english = (await get({ language: 'english' })).data;
    assert.equal(english.artists[0].title, 'English A');
    assert.equal(english.artists[0].entries[1].artist, 'Shared, English A, C', 'Song artist names follow the language setting');
    assert.equal((await fixture.pool.query('SELECT count(*)::int AS n FROM change_log')).rows[0].n, before, 'The tool never writes');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await database.close(); await fixture.dispose();
  }
});

test('Entry previews: one at a time, play/pause/resume, stop at the end, and they hand over with the other players', () => {
  class FakeAudio {
    constructor(src) { this.src = src; this.paused = true; this.currentTime = 0; this.duration = 30; this.listeners = {}; FakeAudio.created.push(this); }
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
    emit(type) { (this.listeners[type] || []).forEach((listener) => listener()); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  FakeAudio.created = [];
  const run = renderer();
  const ctx = (source) => run(source);
  ctx('var stopped = []; stopDetailAudio = () => stopped.push("detail"); stopPreviewAudio = () => stopped.push("edit"); var stopGalleryAudio = () => stopped.push("gallery");');
  const button = () => {
    const value = { classes: new Set(), attributes: {}, icon: { innerHTML: '' }, props: {} };
    value.classList = { toggle: (name, on) => (on ? value.classes.add(name) : value.classes.delete(name)) };
    value.setAttribute = (name, v) => { value.attributes[name] = String(v); };
    value.style = { setProperty: (name, v) => { value.props[name] = v; } };
    value.querySelector = (selector) => (selector === '.gallery-play-icon' ? value.icon : null);
    return value;
  };
  const context = run('this');
  context.Audio = FakeAudio;
  const a = button(), b = button();
  context.a = a; context.b = b;
  ctx("portalToggleToolsAudio(a, { id: 2, title: 'Mapped', audio: 'https://example.test/2.m4a' })");
  assert.equal(FakeAudio.created[0].src, 'https://example.test/2.m4a');
  assert.deepEqual(JSON.parse(ctx('JSON.stringify(stopped)')), ['gallery', 'detail', 'edit'], 'Starting stops the other players');
  assert.equal(a.attributes['aria-label'], 'Pause preview of Mapped');
  assert.ok(a.classes.has('playing') && a.classes.has('is-active'));
  FakeAudio.created[0].currentTime = 15; FakeAudio.created[0].emit('timeupdate');
  assert.equal(a.props['--progress'], '50');
  ctx("portalToggleToolsAudio(a, { id: 2, title: 'Mapped', audio: 'https://example.test/2.m4a' })");
  assert.equal(FakeAudio.created[0].paused, true);
  assert.equal(a.attributes['aria-label'], 'Resume preview of Mapped');
  ctx("portalToggleToolsAudio(a, { id: 2, title: 'Mapped', audio: 'https://example.test/2.m4a' })");
  assert.equal(FakeAudio.created[0].paused, false, 'Resumes the same Audio');
  assert.equal(FakeAudio.created.length, 1);
  // Another row takes over: the first resets.
  ctx("portalToggleToolsAudio(b, { id: 7, title: '', audio: 'https://example.test/7.m4a' })");
  assert.equal(FakeAudio.created[0].paused, true);
  assert.equal(a.attributes['aria-label'], 'Play preview of Mapped');
  assert.equal(a.props['--progress'], '0');
  assert.equal(b.attributes['aria-label'], 'Pause preview of entry 7');
  // The end of a preview stops it; it never moves on to the next row.
  FakeAudio.created[1].emit('ended');
  assert.equal(b.attributes['aria-label'], 'Play preview of entry 7');
  assert.equal(ctx('listAudioPlayer'), null);
  // The Gallery, detail and edit players stop it through stopSectionAudio.
  ctx("portalToggleToolsAudio(b, { id: 7, title: '', audio: 'https://example.test/7.m4a' })");
  ctx('stopSectionAudio()');
  assert.equal(FakeAudio.created[2].paused, true);
  assert.equal(ctx('listAudioPlayer'), null);
  assert.match(fs.readFileSync(path.join(__dirname, '../public/js/gallery-ui.js'), 'utf8'), /stopGalleryAudio\(\);\n {2}stopListAudio\(\);/);
});
