const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const PortalModel = require('../public/js/portal-model');

function renderer() {
  const context = vm.createContext({ PortalModel, URLSearchParams, setTimeout, clearTimeout, fetch: () => { throw new Error('Unexpected network call'); } });
  for (const file of ['js/app-config.js', 'js/api-client.js', 'app.js', 'js/country-ui.js']) {
    let source = fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
    if (file === 'app.js') source = source.slice(0, source.indexOf("$('login-form').addEventListener('submit', handleLogin);"));
    vm.runInContext(source, context, { filename: file });
  }
  return (source) => vm.runInContext(source, context);
}

test('Song creation artist cards edit Location for new artists and for existing artists whose locations were loaded', () => {
  const run = renderer();
  const card = (artist) => run(`renderSongPreviewArtistDetail(${JSON.stringify(artist)}, 0)`);
  const added = card({ artistId: null, createMissing: true, titles: [], countries: [{ countryCode: 'TW', relation: 1 }, { countryCode: '', relation: null }] });
  assert.match(added, /<section class="preview-subsection" data-artist-countries><h5>Location<\/h5><div data-country-list>/);
  assert.deepEqual([...added.matchAll(/data-country-code aria-label="Country code" maxlength="2" placeholder="Country code" value="([A-Z]*)"/g)].map((m) => m[1]), ['TW', ''], 'Filled rows first, empty rows last');
  assert.match(added, /data-preview-search="country"/);
  assert.match(added, /data-add-country>Add Location<\/button><\/section>/);
  assert.ok(added.indexOf('data-artist-countries') < added.indexOf('<h5>Authority</h5>'), 'Location sits between Artwork and Authority');
  assert.match(card({ artistId: null, titles: [] }), /data-artist-countries/, 'A new card without rows still offers Add Location');
  assert.match(card({ artistId: 4, metadataLoaded: true, titles: [], countries: [] }), /data-artist-countries/);
  assert.ok(!card({ artistId: 4, titles: [] }).includes('data-artist-countries'), 'Not loaded: no section, so nothing is sent or cleared');
  assert.ok(!run(`renderSongPreviewArtistDetail(${JSON.stringify({ songArtistIndex: 0 })}, 0, { albumArtist: true, songArtists: [{ artistId: 1, title: 'A' }] })`).includes('data-artist-countries'), 'An album artist that reuses a song artist is edited above');
  // The artist editor keeps its own section around the same rows.
  assert.match(run("renderArtistCountryEditor({ countries: [{ countryCode: 'US', relation: 0 }] })"), /^<section class="preview-section"><h3>Location<\/h3><div data-country-list><div class="country-edit-row" data-country-row>/);

  const errors = (artist) => run(`getPreviewValidationErrors(${JSON.stringify({ song: { titles: [{ locale: 1, title: 'S', fallback: true }], artists: [artist], albums: [] } })})`);
  const titles = [{ locale: 1, title: 'New', fallback: true }];
  assert.equal(errors({ artistId: null, createMissing: true, titles, countries: [{ countryCode: 'TW', relation: 0 }] }).length, 0);
  assert.match(errors({ artistId: null, createMissing: true, titles, countries: [{ countryCode: 'TW', relation: null }] }).join(), /New Artist: choose a location type and country for every Location row/);
  assert.match(errors({ artistId: 3, metadataLoaded: true, titles, countries: [{ countryCode: '', relation: 1 }] }).join(), /Artist 3: choose a location type/);
});

test('Song creation saves Location for new and loaded existing artists and keeps it otherwise', { skip: !process.env.PORTAL_TEST_DB }, async () => {
  const fixture = await require('./database-fixture').createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const title = (value) => [{ locale: 1, title: value, fallback: true }];
  const createSong = async (artists, albums = []) => {
    const groupId = (await fixture.pool.query("INSERT INTO entry_group(status, details) VALUES(0, '{}') RETURNING group_id")).rows[0].group_id;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/entry-groups/${groupId}/status`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changedBy: 'Portal regression', reason: 'Song artist location', status: 'CONFIRMED', createSong: true, songPlan: { song: { titles: title(`Song ${groupId}`), duration: 180000, artists, albums } } })
    });
    return { status: response.status, data: await response.json() };
  };
  const locations = async (artistId) => (await fixture.pool.query('SELECT relation, country_code FROM artist_countries WHERE artist_id = $1 ORDER BY relation, country_code', [artistId])).rows.map((row) => `${row.relation}:${row.country_code}`);
  const artistNamed = async (name) => (await fixture.pool.query('SELECT artist_id FROM artist_titles WHERE title = $1', [name])).rows[0]?.artist_id;
  try {
    await fixture.pool.query("INSERT INTO countries VALUES ('TW'), ('JP'), ('US'); INSERT INTO artist_countries(artist_id, relation, country_code) VALUES (1, 0, 'US'), (2, 1, 'JP')");
    // A new song artist and a new album artist get their Location rows.
    let result = await createSong([{ createMissing: true, titles: title('Located artist'), countries: [{ countryCode: 'TW', relation: 1 }, { countryCode: 'JP', relation: 0 }] }],
      [{ createMissing: true, titles: title('Located album'), albumType: 2, discCount: 1, discNumber: 1, trackNumber: 1, trackCount: 1,
        artists: [{ createMissing: true, titles: title('Located album artist'), countries: [{ countryCode: 'US', relation: 0 }] }] }]);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.deepEqual(await locations(await artistNamed('Located artist')), ['0:JP', '1:TW']);
    assert.deepEqual(await locations(await artistNamed('Located album artist')), ['0:US']);
    const log = (await fixture.pool.query("SELECT count(*)::int AS n FROM change_log WHERE table_name = 'artist_countries' AND row_pk->>'artist_id' = $1", [String(await artistNamed('Located artist'))])).rows[0].n;
    assert.equal(log, 2, 'Audited');

    // A loaded existing artist: the list replaces its locations, also when it is repeated as an album artist without them.
    result = await createSong([{ artistId: 1, metadataLoaded: true, titles: title('Artist one'), countries: [{ countryCode: 'TW', relation: 0 }, { countryCode: 'TW', relation: 1 }] }],
      [{ albumId: 1, titles: title('Album one'), discNumber: 1, trackNumber: 11, artists: [{ artistId: 1, metadataLoaded: true, titles: title('Artist one') }] }]);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.deepEqual(await locations(1), ['0:TW', '1:TW']);
    // Without a countries list (not loaded, or an older client) the locations stay.
    result = await createSong([{ artistId: 2, metadataLoaded: true, titles: title('Artist two') }]);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.deepEqual(await locations(2), ['1:JP']);
    // An empty list clears them; an unknown country rolls the whole song back.
    assert.equal((await createSong([{ artistId: 2, metadataLoaded: true, titles: title('Artist two'), countries: [] }])).status, 200);
    assert.deepEqual(await locations(2), []);
    const songs = (await fixture.pool.query('SELECT count(*)::int AS n FROM songs')).rows[0].n;
    result = await createSong([{ createMissing: true, titles: title('Nowhere artist'), countries: [{ countryCode: 'ZZ', relation: 0 }] }]);
    assert.ok(result.status >= 400, JSON.stringify(result.data));
    assert.equal((await fixture.pool.query('SELECT count(*)::int AS n FROM songs')).rows[0].n, songs);
    assert.equal(await artistNamed('Nowhere artist'), undefined);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await database.close(); await fixture.dispose();
  }
});
