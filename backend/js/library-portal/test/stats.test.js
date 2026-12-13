const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function renderer() {
  const context = vm.createContext({ URLSearchParams, setTimeout, clearTimeout, PortalModel: require('../public/js/portal-model'), PortalGallery: require('../public/js/gallery-model'), PortalEnums: require('../src/enums.json') });
  vm.runInContext("var navIcons = { songs: '<path d=\"M1 1\"/>', artists: '<path/>', albums: '<path/>' }; var portalPreferences = { views: {} };", context);
  for (const file of ['js/app-config.js', 'js/api-client.js', 'app.js', 'js/stats-ui.js']) {
    let source = fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
    if (file === 'app.js') source = source.slice(0, source.indexOf("$('login-form').addEventListener('submit', handleLogin);"));
    vm.runInContext(source, context, { filename: file });
  }
  return (source) => vm.runInContext(source, context);
}
const count = (html, pattern) => (html.match(pattern) || []).length;

const sample = {
  totals: { songs: 4, artists: 2, library_ms: 3 * 3600000 + 25 * 60000, plays: 30, listening_ms: 90 * 60000, snapshot: '2026-11-30' },
  played: {
    plays: {
      songs: [{ id: 2, title: '<b>Loud</b>', sub: 'A', artwork: null, value: 20 }, { id: 1, title: 'Quiet', sub: null, artwork: null, value: 10 }],
      artists: [{ id: 7, title: 'A', artwork: null, value: 2100, songs: 5 }],
      albums: [], countries: [{ id: 'TW', title: 'Taiwan', value: 30, songs: 2 }],
      genres: [{ key: 'pop', label: 'Pop', value: 30, songs: 3 }], languages: [], vocals: [], media: []
    },
    time: {
      songs: [{ id: 1, title: 'Quiet', sub: null, artwork: null, value: 101 * 3600000 }],
      artists: [{ id: 8, title: 'Long', artwork: null, value: 2 * 3600000 + 5 * 60000, songs: 1 }],
      albums: [], countries: [], genres: [], languages: [], vocals: [], media: []
    }
  },
  counts: {
    songs: {
      artists: [{ id: 7, title: 'A', artwork: null, value: 4, albums: 1 }],
      albums: [{ id: 3, title: 'Album', sub: 'A', artwork: null, value: 2 }],
      countries: [{ id: 'TW', title: 'Taiwan', value: 2, artists: 1 }],
      genres: [{ key: 'pop', label: 'Pop', value: 3 }], languages: [], vocals: [], media: []
    },
    time: {
      artists: [{ id: 7, title: 'A', artwork: null, value: 3600000, albums: 1 }],
      albums: [], countries: [],
      genres: [{ key: 'pop', label: 'Pop', value: 41 * 60000 }], languages: [], vocals: [], media: []
    }
  },
  years: [{ year: 2020, total: 2 }, { year: 2023, total: 5 }], undated: 1,
  countries: [{ code: 'TW', title: 'Taiwan', total: 12 }, { code: 'HK', title: 'Hong Kong', total: 3 }, { code: 'XK', title: 'Nowhere', total: 1 }],
  care: {
    songs: { total: 4, authority: 3, artist: 4, album: 4, release_date: 3, genre: 2, language: 4, vocal: 4, audio: 1, artwork: 0, plays: 2 },
    albums: { total: 2, authority: 1, artist: 2, tracks: 2, release_date: 2, artwork: 0 },
    artists: { total: 2, authority: 2, location: 2, artwork: 1, referenced: 2 },
    countries: { total: 3, artist: 3 },
    entries: { total: 4, mapped: 2, matched: 3 },
    entry_groups: { total: 5, reviewed: 3, confirmed_song_of: 2, confirmed_song: 1 },
    entry_mappings: { total: 3, reviewed: 2 },
    issues: { total: 3, resolved: 3 }
  }
};

test('Stats renders the hero, ranked lists, release years, artist locations and a full-width Library care block in order', () => {
  const run = renderer();
  run(`var html = portalStatsHtml(${JSON.stringify(sample)})`);
  const html = run('html');
  assert.match(html, /Estimated listening time<\/h2><p class="stats-hero-value">1 h 30 m<\/p><p class="stats-hero-note">Latest update: 2026-11-30<\/p>/);
  // Only plays and library length remain beside the hero; the nav already shows the record counts.
  assert.deepEqual([...html.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]), ['Plays', 'Library length']);
  assert.match(html, /<dd>3 h 25 m<\/dd>/);
  // Genres, Languages, Vocals and Featured in are covered by Song counts by; Library care is a block of its own at the end.
  const headings = [...html.matchAll(/<h2 id="stats-([\w-]+)">/g)].map((m) => m[1]);
  assert.deepEqual(headings, ['hero', 'played', 'counts', 'years', 'locations', 'care']);
  for (const id of ['played', 'counts', 'years', 'locations']) assert.match(html, new RegExp(`<section class="stats-card stats-card-wide" aria-labelledby="stats-${id}">`), id);
  // Library care is not a card: its heading sits on the page and each entity group is the box, so boxes never nest.
  assert.match(html, /<section class="stats-section stats-card-wide" aria-labelledby="stats-care"><div class="stats-section-head"><h2 id="stats-care">Library care<\/h2>[^]*?<\/div><div class="stats-care" style="--care-chars: \d+"><section class="stats-care-group" aria-labelledby="stats-care-songs">/, 'Library care is grouped by entity');
  assert.ok(!/class="stats-card[^"]*" aria-labelledby="stats-care"/.test(html), 'Library care has no outer card');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'portal.css'), 'utf8');
  assert.ok(!/\.stats-section\s*\{[^}]*(border|background)\s*:/.test(css), 'The Library care section draws no box of its own');
  // Groups are spaced by a top margin (dropped at each column top), so no negative margin pulls the note into the last group.
  assert.match(css, /\.stats-care-group \{[^}]*margin: 16px 0 0;/);
  assert.match(css, /\.stats-care-group:first-child \{ margin-top: 0; \}/);
  assert.ok(!/\.stats-care \{[^}]*margin-bottom: -/.test(css), 'No negative margin under the groups');
  assert.ok(!/stats-card-head"><h2[^>]*>[^]*?<\/h2><p/.test(html), 'Card heads carry no subtitle');
  // Default picker choice is artists: rank, avatar, title, "5 songs", value; switches start off.
  assert.match(html, /<select data-stats-pick="played" aria-label="Most played">[^]*?<option value="artists" selected>artists<\/option>/);
  assert.match(html, /<h2 id="stats-counts">Song counts by<\/h2>/);
  assert.match(html, /<input type="checkbox" role="switch" data-stats-weight="played">/);
  assert.match(html, /<input type="checkbox" role="switch" data-stats-weight="counts">/);
  assert.match(html, /data-stats-open="artist:7" aria-label="1. A, 5 songs: 2,100 plays"><span class="stats-rank-num">1<\/span><span class="stats-avatar is-round"/);
  assert.match(html, /<span class="stats-rank-value">2,100<\/span>/);
  assert.match(html, /data-stats-open="artist:7" aria-label="1. A, 1 album: 4 songs"/);
  assert.match(html, /<p class="stats-note" data-stats-note="played">Plays come from/);
  assert.ok(!/Edit activity|Records|>Genres<|>Languages<|>Vocals<|Featured in|Where artists are from/.test(html));
  assert.ok(!/#[0-9a-f]{6}/i.test(html), 'Marks take their color from the theme, not inline hex values');
});

test('Stats pickers cover every dimension, escape text and remember the choice', () => {
  const run = renderer();
  run(`portalStatsHtml(${JSON.stringify(sample)})`);
  run("portalPreferences.views.stats = { played: 'songs', counts: 'genres' }");
  const songs = run("portalStatsRankBody('played')");
  assert.match(songs, /data-stats-open="song:2"/);
  assert.ok(!songs.includes('<b>Loud</b>'));
  assert.match(songs, /&lt;b&gt;Loud&lt;\/b&gt;/);
  assert.match(songs, /<svg viewBox="0 0 24 24" aria-hidden="true">/, 'Songs without artwork fall back to the songs icon');
  assert.match(run("portalStatsRankBody('counts')"), /aria-label="1. Pop, 75% of the library: 3 songs"[^]*?<span>P<\/span>/);
  run("portalPreferences.views.stats = { played: 'albums', counts: 'bogus' }");
  assert.match(run("portalStatsRankBody('played')"), /No data yet/);
  assert.match(run("portalStatsRankBody('counts')"), /data-stats-open="artist:7"/, 'Unknown choices fall back to artists');
  for (const dimension of ['songs', 'artists', 'albums', 'genres', 'languages', 'vocals', 'media', 'countries']) assert.ok(run(`Object.hasOwn(portalStatsPlayed, '${dimension}')`), dimension);
  for (const dimension of ['artists', 'albums', 'genres', 'languages', 'vocals', 'media', 'countries']) assert.ok(run(`Object.hasOwn(portalStatsCounted, '${dimension}')`), dimension);
});

test('Stats length switches weight rankings by song duration and rename both titles', () => {
  const run = renderer();
  run("portalPreferences.views.stats = { played: 'songs', playedByLength: true, counts: 'genres', countsByLength: true }");
  const html = run(`portalStatsHtml(${JSON.stringify(sample)})`);
  assert.match(html, /<input type="checkbox" role="switch" data-stats-weight="played" checked>/);
  assert.match(html, /<h2 id="stats-played">Most listened<\/h2><span class="stats-pick"><select data-stats-pick="played" aria-label="Most listened">/);
  assert.match(html, /<h2 id="stats-counts">Song durations by<\/h2><span class="stats-pick"><select data-stats-pick="counts" aria-label="Song durations by">/);
  // Weighted rankings come from their own lists (a different order) and show time, not counts.
  assert.match(html, /data-stats-open="song:1" aria-label="1. Quiet: 4 d 5 h"/);
  assert.match(html, /<span class="stats-rank-value">4 d 5 h<\/span>/);
  assert.match(html, /aria-label="1. Pop, 20% of the library length: 41 m"/);
  assert.match(html, /data-stats-note="counts">Total length of the songs\./);
  assert.match(html, /data-stats-note="played">Plays × song length/);
  run("portalPreferences.views.stats = { played: 'artists', playedByLength: 'yes' }");
  assert.equal(run("portalStatsWeighted('played')"), false, 'Only a saved true turns the switch on');
  assert.match(run("portalStatsRankBody('played')"), /2,100 plays/);
  run("portalPreferences.views.stats = { playedByLength: true }");
  assert.match(run("portalStatsRankBody('played')"), /data-stats-open="artist:8" aria-label="1. Long, 1 song: 2 h 5 m"/);
});

test('Artist locations default to a lazily loaded map and switch to a chart', () => {
  const run = renderer();
  const html = run(`portalStatsHtml(${JSON.stringify(sample)})`);
  assert.match(html, /<h2 id="stats-locations">Artist locations<\/h2><div class="stats-segmented" role="group" aria-label="Artist locations view"><button type="button" data-stats-view="map" aria-pressed="true">Map<\/button><button type="button" data-stats-view="chart" aria-pressed="false">Chart<\/button>/);
  assert.match(html, /data-stats-map-pending/, 'The map asset is fetched only when the map is shown');
  assert.match(html, /<td>XK<\/td><td>Nowhere<\/td><td>1<\/td>/, 'The table lists every country');
  run("portalPreferences.views.stats = { locations: 'chart' }");
  const chart = run('portalStatsLocationBody()');
  assert.match(chart, /data-stats-open="country:TW" aria-label="TW · Taiwan: 12 artists"/);
  assert.ok(!chart.includes('data-stats-map-pending'));
  assert.match(chart, /aria-label="XK · Nowhere: 1 artist"/, 'Singular unit for one artist');
  run("portalPreferences.views.stats = { locations: 'globe' }");
  assert.equal(run('portalStatsLocationView()'), 'map', 'Unknown views fall back to the map');
});

test('Library care lists only checks with records left, each with its count, progress and a Review link', () => {
  const run = renderer();
  const { html, open } = JSON.parse(run(`JSON.stringify(portalStatsCareParts(${JSON.stringify(sample.care)}))`));
  const groups = [...html.matchAll(/<h3 id="stats-care-([\w]+)"><span>([^<]+)<\/span><span class="stats-care-total">([^<]+)<\/span><\/h3>/g)].map((m) => [m[1], m[2], m[3]]);
  assert.deepEqual(groups, [['songs', 'Songs', '4'], ['albums', 'Albums', '2'], ['artists', 'Artists', '2'], ['countries', 'Countries', '3'],
    ['entries', 'Entries', '4'], ['entry_groups', 'Entry groups', '5'], ['entry_mappings', 'Entry mappings', '3'], ['issues', 'Issues', '3']]);
  const items = [...html.matchAll(/data-stats-fix="([\w]+:[\w]+)"/g)].map((m) => m[1]);
  // Songs: authority 3/4, release date 3/4, genre 2/4, preview 1/4, artwork 0/4, plays 2/4 are open; the rest are done.
  assert.deepEqual(items, ['songs:authority', 'songs:release_date', 'songs:genre', 'songs:audio', 'songs:artwork', 'songs:plays',
    'albums:authority', 'albums:artwork', 'artists:artwork', 'entries:mapped', 'entries:matched',
    'entry_groups:reviewed', 'entry_groups:confirmed_song', 'entry_mappings:reviewed']);
  assert.equal(open, items.length, 'The card head counts the checks to review');
  // The count leads, then what the records lack, progress (floored) and the remaining figure.
  assert.match(html, /<li class="stats-care-item"><span class="stats-care-count">1<\/span><span class="stats-care-text"><span class="stats-care-gap">song without an authority<\/span><span class="stats-care-bar" aria-hidden="true"><span style="width: 75%"><\/span><\/span><span class="stats-care-meta">75% complete · 3 of 4<\/span><\/span><button type="button" class="stats-care-go" data-stats-fix="songs:authority" aria-label="Review 1 song without an authority \(75% complete\)">Review<svg/);
  // Only the Review label is clickable: one button per item, nothing else interactive, and no hover style on the row.
  assert.equal((html.match(/<button/g) || []).length, items.length);
  assert.ok(!/<li[^>]*><button/.test(html), 'The row is not a button');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'portal.css'), 'utf8');
  assert.ok(!/\.stats-care-item:(hover|focus)/.test(css), 'No hover or focus style on the whole row');
  assert.ok(!/\.stats-care-item\s*\{[^}]*cursor/.test(css), 'The row has no pointer cursor');
  // Counts share one width (the widest count), so text and bars start at the same x in every group.
  assert.match(html, /^<div class="stats-care" style="--care-chars: 1">/);
  assert.match(css, /\.stats-care-count \{ width: calc\(var\(--care-chars, 3\) \* 1ch\);/);
  assert.match(css, /\.stats-care-item \{[^}]*grid-template-columns: auto minmax\(0, 1fr\) auto;/);
  const wide = JSON.parse(run(`JSON.stringify(portalStatsCareParts({ songs: { total: 12345, authority: 10 } }))`)).html;
  assert.match(wide, /--care-chars: 6/, '12,335 left takes six characters');
  assert.match(html, /aria-label="Review 4 songs without artwork \(0% complete\)"/, 'Plural noun');
  assert.match(html, /aria-label="Review 2 entries not mapped to a song \(50% complete\)"/);
  // A scoped check uses its own denominator: 1 of 2 confirmed groups has a song.
  assert.match(html, /50% complete · 1 of 2<\/span><\/span><button type="button" class="stats-care-go" data-stats-fix="entry_groups:confirmed_song" aria-label="Review 1 entry group confirmed without a song \(50% complete\)"/);
  assert.match(html, /aria-label="Review 1 entry mapping waiting for review \(66% complete\)"/, '2 of 3 floors to 66%, never rounds up');
  // Finished checks collapse into one line named after the Missing filter options; a fully done entity says so.
  assert.match(html, /aria-labelledby="stats-care-songs">[^]*?Complete: Artist, Album, Language, Known vocal<\/span>/);
  assert.match(html, /aria-labelledby="stats-care-countries">[^]*?<span>All checks complete<\/span>/);
  assert.match(html, /aria-labelledby="stats-care-issues">[^]*?<span>All checks complete<\/span>/);
  assert.ok(!/stats-care-countries">[^]*?<ul/.test(html.slice(html.indexOf('stats-care-countries'), html.indexOf('stats-care-entries'))), 'No item list when nothing is left');
  // Nothing at all: a plain note, not a misleading "complete".
  const empty = run('portalStatsCareBody({})');
  assert.match(empty, /aria-labelledby="stats-care-songs">[^]*?<p class="stats-care-done is-empty">No songs yet<\/p>/);
  assert.ok(!empty.includes('data-stats-fix'));
  assert.match(run(`portalStatsCareBody({ songs: { total: 5 } })`), /aria-label="Review 5 songs without a preview \(0% complete\)"/, 'Missing counts read as 0 passed');
  assert.ok(!run(`portalStatsCareBody({ songs: { total: '<b>' } })`).includes('<b>'));
  // The head summary.
  const page = run(`portalStatsHtml(${JSON.stringify(sample)})`);
  assert.match(page, /<h2 id="stats-care">Library care<\/h2><span class="stats-care-summary">14 checks to review<\/span>/);
  const done = Object.fromEntries(Object.entries(sample.care).map(([entity, counts]) => [entity, Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, key.endsWith('_of') || key === 'total' ? value : counts[`${key}_of`] ?? counts.total]))]));
  assert.match(run(`portalStatsHtml(${JSON.stringify({ ...sample, care: done })})`), /<span class="stats-care-summary">All checks complete<\/span>/);
});

test('Library care Review links open the list filtered to the records that still fail the check', async () => {
  const run = renderer();
  run(`var navigated = []; portalNavigate = async (resource, prefs) => { navigated.push([resource, prefs]); };
    portalView = () => ({ page: 3, pageSize: 50, search: 'old', filters: [{ field: 'id', operator: 'eq', value: '9' }], sort: [{ field: 'title', direction: 'asc' }], includeResolved: true, includeConfirmed: true });`);
  const target = (entity, key) => JSON.parse(run(`JSON.stringify(portalStatsFixTarget('${entity}', '${key}'))`));
  const missing = (value) => [{ field: 'missing', operator: 'eq', value }];
  assert.deepEqual(target('songs', 'authority'), { resource: 'songs', prefs: { filters: missing('authority') } });
  assert.deepEqual(target('countries', 'artist'), { resource: 'countries', prefs: { filters: missing('artist') } });
  assert.deepEqual(target('entries', 'matched'), { resource: 'entries', prefs: { filters: missing('matched') } });
  // Confirmed groups are hidden unless asked for; pending review must not show them.
  assert.deepEqual(target('entry_groups', 'confirmed_song'), { resource: 'entry-groups', prefs: { filters: missing('confirmed_song'), includeConfirmed: true } });
  assert.deepEqual(target('entry_groups', 'reviewed'), { resource: 'entry-groups', prefs: { filters: missing('reviewed'), includeConfirmed: false } });
  // Lists without a Missing filter use their existing filters.
  assert.deepEqual(target('entry_mappings', 'reviewed'), { resource: 'mappings', prefs: { filters: [{ field: 'status', operator: 'eq', value: '0' }] } });
  assert.deepEqual(target('issues', 'resolved'), { resource: 'issues', prefs: { filters: [], includeResolved: false } });
  assert.equal(run("portalStatsFixTarget('songs', 'nope')"), null);
  assert.equal(run("portalStatsFixTarget('nope', 'authority')"), null);
  // Navigation replaces filters and search, starts at page 1 and keeps the list's sort and page size.
  await run("portalStatsFix('albums', 'release_date')");
  assert.deepEqual(JSON.parse(run('JSON.stringify(navigated)')), [['albums', { page: 1, pageSize: 50, search: '', filters: missing('release_date'), sort: [{ field: 'title', direction: 'asc' }], includeResolved: true, includeConfirmed: true }]]);
  // Every rendered item resolves to a target whose Missing value the list accepts.
  const { fields } = require('../public/js/portal-model');
  const html = run(`portalStatsCareBody(${JSON.stringify(Object.fromEntries(Object.keys(sample.care).map((entity) => [entity, { total: 1 }])))})`);
  for (const [, entity, key] of html.matchAll(/data-stats-fix="(\w+):(\w+)"/g)) {
    const { resource, prefs } = target(entity, key);
    for (const rule of prefs.filters) {
      const field = fields[resource].find((f) => f.key === rule.field);
      assert.ok(field, `${entity}:${key} → ${resource}.${rule.field}`);
      if (field.type === 'missing') assert.ok(Object.hasOwn(field.options, rule.value), `${resource} Missing offers ${rule.value}`);
    }
  }
});

test('Library care: compilations need no album artist, and an artist kept only for a relation is referenced', () => {
  const { missingPredicate } = require('../src/care');
  const album = missingPredicate('albums', 'artist');
  assert.match(album, /p\.album_type = 3 OR EXISTS \(SELECT 1 FROM album_artists x WHERE x\.album_id = p\.album_id\)/);
  const artist = missingPredicate('artists', 'referenced');
  for (const ref of ['song_artists x WHERE x.artist_id', 'album_artists x WHERE x.artist_id', 'artist_relations x WHERE x.artist_id = p.artist_id OR x.ref_artist_id = p.artist_id']) assert.ok(artist.includes(ref), ref);
  for (const own of ['artist_authorities', 'artist_alias', 'artist_titles', 'artist_countries']) assert.ok(!artist.includes(own), `${own} is the artist's own data, not a reference`);
  assert.equal(missingPredicate('artists', 'credited'), null, 'The old key is gone');
});

test('Library care checks, the Missing filter options and the API queries agree', () => {
  const run = renderer();
  const { CARE } = require('../src/stats');
  const { CARE_CHECKS } = require('../src/care');
  const { missing } = require('../public/js/portal-model');
  const ui = JSON.parse(run('JSON.stringify(portalStatsCare)'));
  assert.deepEqual(ui.map(([entity]) => entity), Object.keys(CARE), 'Same entities in the same order');
  for (const [entity, resource, , , , checks] of ui) {
    assert.deepEqual(checks.map(([key]) => key), Object.keys(CARE_CHECKS[entity].checks), `${entity}: same checks in the same order`);
    const columns = [...CARE[entity].matchAll(/ AS (\w+)/g)].map((m) => m[1]);
    for (const [key] of checks) assert.ok(columns.includes(key), `${entity}.${key} is queried`);
    // Lists with a Missing filter offer exactly the entity's checks.
    if (CARE_CHECKS[entity].resource) {
      assert.equal(CARE_CHECKS[entity].resource, resource, entity);
      assert.deepEqual(Object.keys(missing[resource]), Object.keys(CARE_CHECKS[entity].checks), `${resource} Missing options`);
    }
  }
  assert.deepEqual(Object.keys(missing).sort(), Object.values(CARE_CHECKS).map((item) => item.resource).filter(Boolean).sort());
});

test('Meter rows share one value width so bars start at the same point', () => {
  const run = renderer();
  // Values of different lengths (357 vs 61) must not give rows different value columns.
  const html = run(`portalStatsMeters([{ label: 'US', value: 357 }, { label: 'TW', value: 61 }, { label: 'XK', value: 1 }])`);
  assert.match(html, /^<ol class="stats-meters" style="--rows: 2; --value-chars: 3">/);
  assert.equal(count(html, /--value-chars/g), 1, 'The width is set once on the list, not per row');
  const longest = run(`portalStatsMeters([{ label: 'A', value: 5 }], { figure: () => '12 h 30 m' })`);
  assert.match(longest, /--value-chars: 9/, 'The width follows the formatted figure, not the raw value');
  const css = fs.readFileSync(path.join(__dirname, '../public/portal.css'), 'utf8');
  const columns = [...css.matchAll(/\.stats-meter \{[^}]*grid-template-columns: ([^;]+);/g)].map((m) => m[1]);
  assert.equal(columns.length, 2, 'Wide and narrow meter layouts');
  for (const value of columns) assert.match(value, /calc\(\(var\(--value-chars, 4\) \+ 1\) \* 1ch\)$/, 'No auto value column that varies per row');
});

test('Artist locations map shades countries on a log scale, marks tiny places and lists unmapped codes', () => {
  const run = renderer();
  assert.deepEqual(JSON.parse(run('JSON.stringify(portalStatsBins(3))')), [{ from: 1, to: 1, level: 1 }, { from: 2, to: 2, level: 3 }, { from: 3, to: 3, level: 5 }]);
  assert.deepEqual(JSON.parse(run('JSON.stringify(portalStatsBins(1))')), [{ from: 1, to: 1, level: 5 }]);
  assert.deepEqual(JSON.parse(run('JSON.stringify(portalStatsBins(100))')).map((b) => [b.from, b.to, b.level]), [[1, 3, 1], [4, 6, 2], [7, 16, 3], [17, 40, 4], [41, 100, 5]]);
  const map = { width: 100, height: 50, land: ['M0 0l1 1z'], countries: { TW: { name: 'Taiwan', d: 'M1 1l2 2z' }, HK: { name: 'Hong Kong', d: 'M3 3l.1 .1z', marker: [3, 3] }, JP: { name: 'Japan', d: 'M5 5l1 1z' } } };
  const svg = run(`portalStatsMap(${JSON.stringify(map)}, ${JSON.stringify(sample.countries)})`);
  assert.match(svg, /<svg viewBox="0 0 100 50" role="group" aria-label="World map of artists per country">/);
  assert.match(svg, /<path class="stats-country" d="M1 1l2 2z" data-level="5" tabindex="0" role="button" aria-label="Taiwan: 12 artists" data-stats-tip="Taiwan: 12 artists" data-stats-open="country:TW"\/>/);
  assert.match(svg, /<path class="stats-land" d="M5 5l1 1z"\/>/, 'Countries without artists stay neutral and inert');
  assert.match(svg, /<path class="stats-country-shape" data-level="\d" d="M3 3l\.1 \.1z"\/>[^]*<circle class="stats-country stats-marker" cx="3" cy="3" r="3.5" data-level="\d"[^>]*data-stats-open="country:HK"/);
  assert.ok(svg.indexOf('stats-land') < svg.indexOf('stats-country'), 'Filled countries draw above empty land');
  assert.match(svg, /Not on the map: Nowhere \(1\)/);
  assert.match(svg, /<span>Artists<\/span>[^]*?None<\/span><\/div>/);
  assert.ok(!/#[0-9a-f]{6}/i.test(svg));
  assert.match(run('portalStatsMap({ width: 1, height: 1, land: [], countries: {} }, [])'), /No artist locations yet/);
});

test('World map asset is keyed by ISO code, projected and small enough to serve', () => {
  const file = path.join(__dirname, '../public/data/world-map.json');
  const map = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(map.width, 1000);
  assert.ok(map.height > 400 && map.height < 520, 'Equal Earth without Antarctica');
  assert.ok(Object.keys(map.countries).length > 200);
  for (const code of ['TW', 'JP', 'US', 'KR', 'HK', 'MO', 'SG', 'FR', 'NO']) assert.ok(map.countries[code]?.d.startsWith('M'), code);
  for (const code of ['HK', 'MO', 'SG']) assert.equal(map.countries[code].marker.length, 2, `${code} gets a marker`);
  assert.ok(!map.countries.AQ);
  assert.ok(Object.keys(map.countries).every((code) => /^[A-Z]{2}$/.test(code)));
  assert.ok(fs.statSync(file).size < 250 * 1024);
});

test('Stats listening time switches to days past 100 hours and to years past 365 days', () => {
  const run = renderer();
  const h = 3600000;
  const format = (ms) => run(`portalStatsDuration(${ms})`);
  assert.equal(format(45 * 60000), '45 m');
  assert.equal(format(99 * h + 59 * 60000), '99 h 59 m');
  assert.equal(format(100 * h), '4 d 4 h');
  assert.equal(format(364 * 24 * h + 23 * h), '364 d 23 h');
  assert.equal(format(365 * 24 * h), '1 y 0.00 d');
  assert.equal(format((2 * 365 + 10.5) * 24 * h), '2 y 10.50 d');
});

test('Stats release years split into clusters at long gaps and keep the axis rules', () => {
  const run = renderer();
  assert.deepEqual(JSON.parse(run('JSON.stringify(portalStatsNiceMax(42))')), { max: 60, step: 20 });
  assert.deepEqual(JSON.parse(run('JSON.stringify(portalStatsNiceMax(0))')), { max: 1, step: 1 });
  const years = run(`portalStatsYears(${JSON.stringify(sample.years)}, 1)`);
  assert.equal(count(years, /class="stats-column[ "]/g), 4, 'Missing years inside a cluster are drawn as empty columns');
  assert.equal(count(years, /stats-break/g), 0);
  assert.match(years, /is-peak" tabindex="0" role="button" data-stats-open="year:2023" aria-label="2023: 5 songs, open details"/);
  assert.match(years, /role="img" aria-label="2021: 0 songs"[^>]*><span class="stats-column-bar" style="height: 0">/, 'Empty years do not open details');
  assert.ok(!years.includes('data-stats-open="year:2021"'));
  assert.match(years, /<td>Unknown<\/td><td>1<\/td>/);
  // Classical outliers: two small far-apart clusters share one sparse segment, then a break, then the dense era.
  const spread = [{ year: 1790, total: 1 }, { year: 1791, total: 1 }, { year: 1850, total: 1 }];
  for (let year = 1990; year <= 2025; year++) if (year !== 2000) spread.push({ year, total: 10 });
  const segments = JSON.parse(run(`JSON.stringify(portalStatsClusters(${JSON.stringify(spread)}))`));
  assert.deepEqual(segments.map((s) => [s.sparse, s.first, s.last, s.columns.length, s.total]), [[true, 1790, 1850, 3, 3], [false, 1990, 2025, 36, 350]]);
  const html = run(`portalStatsYears(${JSON.stringify(spread)}, 0)`);
  assert.equal(count(html, /class="stats-break"/g), 1);
  assert.match(html, /<b>1790–1850<\/b><span>3 songs<\/span>/);
  assert.match(html, /<b>1990–2025<\/b><span>350 songs<\/span>/);
  assert.match(html, /aria-label="2000: 0 songs"/);
  assert.ok(!html.includes('aria-label="1800: 0 songs"'), 'Sparse segments list only years with songs');
  assert.match(html, /aria-label="1790: 1 song, open details"[^>]*><span class="stats-column-bar" style="height: max\(2px, /, 'Non-empty bars stay visible');
  assert.match(run(`portalStatsYearsNote(${JSON.stringify(spread)}, 2)`), /Gaps longer than 10 years are cut from the axis; small clusters show only years with songs\. 2 songs without a release date\./);
  // Two dense clusters are both kept whole, separated by a break.
  const two = JSON.parse(run('JSON.stringify(portalStatsClusters([{ year: 1960, total: 50 }, { year: 1962, total: 50 }, { year: 2000, total: 50 }]))'));
  assert.deepEqual(two.map((s) => [s.sparse, s.columns.length]), [[false, 3], [false, 1]]);
});

test('Release year details: tiles, artists, albums with Show all, song cards and year steps', () => {
  const run = renderer();
  const tiles = run(`portalYearSummary({ songs: 12, dated: 48, albums: 3, length_ms: 2 * 3600000 + 5 * 60000, plays: 1234 })`);
  assert.match(tiles, /<dt>Songs<\/dt><dd>12<\/dd><dd class="year-tile-sub">25% of dated songs<\/dd>/);
  assert.match(tiles, /<dt>Albums<\/dt><dd>3<\/dd>/);
  assert.match(tiles, /<dt>Length<\/dt><dd>2 h 5 m<\/dd>/);
  assert.match(tiles, /<dt>Plays<\/dt><dd>1,234<\/dd>/);
  const artists = run(`portalYearArtists([{ artist_id: 7, title: '<b>A</b>', artwork: null, songs: 3 }, { artist_id: 8, title: null, songs: 1 }])`);
  assert.match(artists, /data-year-artist="7"[^>]*aria-label="&lt;b&gt;A&lt;\/b&gt;, 3 songs"><span class="year-artist-name">&lt;b&gt;A&lt;\/b&gt;<\/span><span class="year-artist-count">3 songs<\/span>/);
  assert.match(artists, /Artist 8<\/span><span class="year-artist-count">1 song</);
  assert.match(run('portalYearArtists([])'), /No credited artists/);
  const albums = Array.from({ length: 10 }, (_, i) => ({ album_id: i + 1, title: `Album ${i + 1}`, artists: 'X', album_type: 2, release_date: '2020-01-0' + (i % 9 + 1), tracks: i ? 2 : 1 }));
  const short = run(`portalYearAlbums(${JSON.stringify(albums)})`);
  assert.equal(count(short, /data-year-album=/g), 8, 'Only the first albums show until Show all');
  assert.match(short, /data-year-all-albums>Show all 10 albums</);
  assert.match(short, /Album · 2020-01-01 · 1 track</);
  const all = run(`portalYearAlbums(${JSON.stringify(albums)}, true)`);
  assert.equal(count(all, /data-year-album=/g), 10);
  assert.ok(!all.includes('data-year-all-albums'));
  assert.match(run('portalYearAlbums([])'), /No albums released this year/);
  const played = run(`portalYearSongCard({ song_id: 5, title: 'S', artists: 'A, B', release_date: '2020-03-04', duration: 200000, audio: ' https://a.test/x.m4a ', plays: 1 })`);
  assert.match(played, /data-year-song="5">S<\/button><div class="detail-mini-meta">A, B<\/div><div class="detail-mini-meta">2020-03-04 · 3:20 · 1 play<\/div>/);
  assert.match(played, /data-audio-url="https:\/\/a.test\/x.m4a"/);
  const silent = run(`portalYearSongCard({ song_id: 6, title: null, artists: null, release_date: '2020-03-04', duration: null, audio: null, plays: null })`);
  assert.match(silent, />Song 6<\/button><div class="detail-mini-meta">2020-03-04 · no play data<\/div>/);
  assert.ok(!silent.includes('data-detail-audio-player'));
  assert.match(run("portalYearStep(2019, 'Previous year,', 'previous')"), /data-year-step="2019" aria-label="Previous year, 2019" title="2019">‹ 2019</);
  assert.match(run("portalYearStep(null, 'Next year,', 'next')"), /disabled aria-label="No next year">›</);
  const source = fs.readFileSync(path.join(__dirname, '../public/js/portal-ui.js'), 'utf8');
  assert.match(source, /if \(table === 'year'\) \{ portalDetailRequest\+\+; stopDetailAudio\(\); return await portalYearDetail\(id, request\); \}/);
});

test('Stats is a restorable view placed between Gallery and Tools', () => {
  const PortalModel = require('../public/js/portal-model');
  assert.equal(PortalModel.restore({ version: '1.3', view: 'stats' }).view, 'stats');
  const source = fs.readFileSync(path.join(__dirname, '../public/js/portal-ui.js'), 'utf8');
  assert.match(source, /item\('gallery', 'Gallery'\)\}\$\{item\('stats', 'Stats'\)\}\$\{item\('tools', 'Tools'\)\}\$\{item\('settings', 'Settings'\)\}/);
});

test('Stats API reports plays, rankings by count and by length, locations and care read-only', { skip: !process.env.PORTAL_TEST_DB }, async () => {
  const fixture = await require('./database-fixture').createFixture();
  const { app, database } = require('../server');
  database.configStore.readDatabaseConfig = async () => fixture.config;
  await database.connect(fixture.config);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const get = async (route, params = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}?${new URLSearchParams(params)}`);
    return { status: response.status, data: await response.json() };
  };
  try {
    await fixture.pool.query(`INSERT INTO sources(export_date,import_date,source_file,source_type) VALUES('2025-06-01','2025-06-02','second.json',1);
      INSERT INTO song_play_counts VALUES (1,1,5,'2025-01-01'),(1,1,9,'2025-06-01'),(1,2,7,'2025-06-01'),(2,1,20,'2025-06-01'),(3,1,0,'2025-06-01');
      INSERT INTO countries VALUES ('JP'),('TW');
      INSERT INTO country_titles(country_code,locale,title,normalized_title,fallback) VALUES ('JP',1,'Japan','japan',true),('TW',1,'Taiwan','taiwan',true);
      INSERT INTO artist_countries(artist_id,country_code,relation) VALUES (1,'TW',0),(1,'JP',1),(2,'TW',0);
      -- Library care edge cases: album 2 is a Compilation without artists (fine), album 3 an Album without artists (flagged);
      -- artist 4 appears only in a relation (fine), artist 5 is referenced nowhere (flagged).
      INSERT INTO albums(album_type,disc_count) VALUES (3,1),(2,1);
      INSERT INTO artists(artist_tag) VALUES (3),(3);
      INSERT INTO artist_titles(artist_id,locale,title,normalized_title,fallback) VALUES (4,1,'Member only','member only',true),(5,1,'Orphan','orphan',true);
      INSERT INTO artist_relations VALUES (4,1,1);`);
    const before = (await fixture.pool.query('SELECT count(*)::int AS n FROM change_log')).rows[0].n;
    const { status, data } = await get('/api/v1/stats');
    assert.equal(status, 200, JSON.stringify(data));
    assert.deepEqual(Object.keys(data).sort(), ['care', 'countries', 'counts', 'played', 'totals', 'undated', 'years']);
    // Latest snapshot per song; on the same date the larger count wins (song 1 → 9, not 7 or 5).
    assert.equal(data.totals.plays, 29);
    assert.equal(data.totals.listening_ms, 9 * 180001 + 20 * 180002);
    assert.equal(data.totals.snapshot, '2025-06-01');
    assert.equal(data.totals.songs, 125);
    const ranks = (rows, ...keys) => rows.map((row) => keys.map((key) => row[key]));
    const plays = data.played.plays;
    assert.deepEqual(ranks(plays.songs, 'id', 'value'), [[2, 20], [1, 9]]);
    assert.equal(plays.songs[1].sub, 'A', 'Song detail lists main artists only');
    assert.deepEqual(ranks(plays.artists, 'id', 'value', 'songs'), [[1, 29, 3], [2, 29, 2], [3, 29, 3]]);
    assert.deepEqual(ranks(plays.albums, 'id', 'value', 'songs', 'sub'), [[1, 9, 1, 'A, C, B']]);
    assert.deepEqual(ranks(plays.countries, 'id', 'title', 'value', 'songs'), [['JP', 'Japan', 29, 3], ['TW', 'Taiwan', 29, 2]]);
    // Group rankings use the Gallery grouping: song 1 is Chinese, English and Japanese; songs 2 and 3 are undefined.
    assert.deepEqual(ranks(plays.languages, 'key', 'value')[0], ['undefined', 20]);
    assert.deepEqual(new Set(plays.languages.slice(1).map((row) => `${row.key}:${row.value}`)), new Set(['chinese:9', 'english:9', 'japanese:9']));
    for (const dimension of ['genres', 'vocals', 'media']) for (const row of plays[dimension]) assert.ok(row.label && row.value > 0, dimension);
    // Song counts in played rankings include songs without play data, so they match the Song counts section.
    const undefinedSongs = data.counts.songs.languages.find((row) => row.key === 'undefined').value;
    assert.ok(undefinedSongs > 2);
    assert.equal(plays.languages[0].songs, undefinedSongs, 'Songs without play counts still count as credits');
    // By length: plays × duration (song i lasts 180000 + i ms).
    const song1 = 9 * 180001, song2 = 20 * 180002;
    const time = data.played.time;
    assert.deepEqual(ranks(time.songs, 'id', 'value'), [[2, song2], [1, song1]]);
    assert.deepEqual(ranks(time.artists, 'id', 'value', 'songs'), [[1, song1 + song2, 3], [2, song1 + song2, 2], [3, song1 + song2, 3]]);
    assert.deepEqual(ranks(time.albums, 'id', 'value'), [[1, song1]]);
    assert.deepEqual(ranks(time.countries, 'id', 'value'), [['JP', song1 + song2], ['TW', song1 + song2]]);
    assert.deepEqual(ranks(time.languages, 'key', 'value')[0], ['undefined', song2]);
    const counts = data.counts.songs;
    assert.deepEqual(ranks(counts.artists, 'id', 'value', 'albums'), [[1, 3, 1], [3, 3, 1], [2, 2, 1]]);
    assert.deepEqual(ranks(counts.albums, 'id', 'value'), [[1, 1]]);
    assert.deepEqual(ranks(counts.countries, 'id', 'value', 'artists'), [['JP', 3, 1], ['TW', 2, 1]]);
    const lengths = data.counts.time;
    assert.deepEqual(ranks(lengths.artists, 'id', 'value', 'albums'), [[1, 540006, 1], [3, 540006, 1], [2, 360003, 1]]);
    assert.deepEqual(ranks(lengths.albums, 'id', 'value'), [[1, 180001]]);
    assert.deepEqual(ranks(lengths.countries, 'id', 'value', 'artists'), [['JP', 540006, 1], ['TW', 360003, 1]]);
    const library = 125 * 180000 + (125 * 126) / 2;
    assert.equal(data.totals.library_ms, library);
    assert.deepEqual(ranks(lengths.languages, 'key', 'value')[0], ['undefined', library - 180001]);
    // Group song counts use the Gallery grouping, so they agree with Gallery's section counts;
    // a group holding every song weighs the whole library.
    for (const [dimension, groupBy] of [['genres', 'genre'], ['languages', 'locale'], ['vocals', 'vocal'], ['media', 'media']]) {
      const gallery = await get('/api/v1/gallery', { mode: 'songs', groupBy });
      const totals = new Map(gallery.data.groups.filter((group) => !group.depth).map((group) => [group.key, group.total]));
      assert.deepEqual(new Map(counts[dimension].map((row) => [row.key, row.value])), new Map([...totals].sort((x, y) => y[1] - x[1]).slice(0, 10)), dimension);
      for (const row of lengths[dimension]) if (totals.get(row.key) === 125) assert.equal(row.value, library, `${dimension} ${row.key}`);
    }
    assert.deepEqual(counts.languages.map((row) => row.key), ['undefined', 'chinese', 'english', 'japanese']);
    assert.deepEqual(data.years, [{ year: 2024, total: 125 }]);
    assert.equal(data.undated, 0);
    assert.deepEqual(data.countries, [{ code: 'JP', title: 'Japan', total: 1 }, { code: 'TW', title: 'Taiwan', total: 1 }]);
    // Library care, per entity. Each check is recounted here a different way (distinct ids, unions) than the API's EXISTS filters.
    const n = async (sql) => (await fixture.pool.query(`SELECT (${sql})::int AS n`)).rows[0].n;
    const distinct = (column, table, where = 'true') => n(`SELECT count(DISTINCT ${column}) FROM ${table} WHERE ${where}`);
    const care = data.care;
    assert.deepEqual(Object.keys(care), ['songs', 'albums', 'artists', 'countries', 'entries', 'entry_groups', 'entry_mappings', 'issues']);
    assert.deepEqual(care.songs, {
      total: 125,
      authority: await distinct('song_id', 'song_authorities'),
      artist: await distinct('song_id', 'song_artists'),
      album: await distinct('song_id', 'album_tracks'),
      release_date: 125,
      genre: await n('SELECT count(*) FROM songs WHERE genre_tag <> 0'),
      language: await distinct('song_id', 'song_locales', 'locale IS NOT NULL AND locale <> 1'),
      vocal: await n('SELECT count(*) FROM songs WHERE vocal <> 4'),
      audio: await n("SELECT count(*) FROM songs WHERE btrim(coalesce(audio, '')) <> ''"),
      artwork: await distinct('t.song_id', "album_tracks t JOIN albums a USING (album_id)", "btrim(coalesce(a.artwork, '')) <> ''"),
      plays: 3
    });
    assert.deepEqual(care.albums, {
      total: await n('SELECT count(*) FROM albums'),
      authority: await distinct('album_id', 'album_authorities'),
      artist: await n('SELECT count(*) FROM albums a WHERE a.album_type = 3 OR a.album_id IN (SELECT album_id FROM album_artists)'),
      tracks: await distinct('album_id', 'album_tracks'),
      release_date: await n('SELECT count(*) FROM albums WHERE release_date IS NOT NULL'),
      artwork: await n("SELECT count(*) FROM albums WHERE btrim(coalesce(artwork, '')) <> ''")
    });
    assert.deepEqual(care.artists, {
      total: await n('SELECT count(*) FROM artists'),
      authority: await distinct('artist_id', 'artist_authorities'),
      location: 2,
      artwork: await n("SELECT count(*) FROM artists WHERE btrim(coalesce(artwork, '')) <> ''"),
      referenced: await distinct('artist_id', '(SELECT artist_id FROM song_artists UNION SELECT artist_id FROM album_artists UNION SELECT artist_id FROM artist_relations UNION SELECT ref_artist_id FROM artist_relations) u')
    });
    assert.deepEqual(care.countries, { total: 2, artist: 2 });
    assert.deepEqual(care.entries, {
      total: await n('SELECT count(*) FROM entries'),
      mapped: await distinct('entry_id', 'entry_mapping', 'status = 1'),
      matched: await distinct('entry_id', '(SELECT entry_id FROM entry_mapping UNION SELECT entry_id FROM entry_group_entries) u')
    });
    assert.deepEqual(care.entry_groups, {
      total: await n('SELECT count(*) FROM entry_group'),
      reviewed: await n('SELECT count(*) FROM entry_group WHERE status IN (1, 2)'),
      confirmed_song_of: await n('SELECT count(*) FROM entry_group WHERE status = 1'),
      confirmed_song: await n('SELECT count(canonical_song_id) FROM entry_group WHERE status = 1')
    });
    assert.deepEqual(care.entry_mappings, { total: await n('SELECT count(*) FROM entry_mapping'), reviewed: await n('SELECT count(*) FROM entry_mapping WHERE status IN (1, 2)') });
    assert.deepEqual(care.issues, { total: await n('SELECT count(*) FROM entry_issues'), resolved: await n('SELECT count(resolved_at) FROM entry_issues') });
    // Each Review link's filtered list holds exactly the records Stats counts as left.
    const { CARE_CHECKS } = require('../src/care');
    for (const [entity, { resource, checks }] of Object.entries(CARE_CHECKS)) {
      if (!resource) continue;
      for (const key of Object.keys(checks)) {
        const left = (care[entity][`${key}_of`] ?? care[entity].total) - care[entity][key];
        const list = await get(`/api/v1/${resource}`, { filters: JSON.stringify([{ field: 'missing', operator: 'eq', value: key }]), includeConfirmed: 'true' });
        assert.equal(list.status, 200, `${resource}:${key} ${JSON.stringify(list.data)}`);
        assert.equal(list.data.total, left, `${resource} Missing ${key} lists what Stats counts as left`);
      }
    }
    // The links for lists without a Missing filter: pending mappings and unresolved issues.
    assert.equal((await get('/api/v1/mappings', { filters: JSON.stringify([{ field: 'status', operator: 'eq', value: '0' }]) })).data.total, care.entry_mappings.total - care.entry_mappings.reviewed);
    assert.equal((await get('/api/v1/issues')).data.total, care.issues.total - care.issues.resolved);
    // Only the non-compilation album and the artist referenced nowhere are left to review.
    const ids = async (route, key, value) => (await get(route, { pageSize: 100, filters: JSON.stringify([{ field: 'missing', operator: 'eq', value }]) })).data.rows.map((row) => row[key]);
    assert.deepEqual(await ids('/api/v1/albums', 'album_id', 'artist'), [3], 'A Compilation without artists is fine');
    assert.deepEqual(await ids('/api/v1/artists', 'artist_id', 'referenced'), [5], 'An artist kept for a relation is referenced');
    // Gallery shares the field list, so its Song filter accepts Missing too.
    const gallery = await get('/api/v1/gallery', { mode: 'songs', groupBy: 'vocal', filters: JSON.stringify([{ field: 'missing', value: 'authority' }]) });
    assert.equal(gallery.status, 200, JSON.stringify(gallery.data));
    assert.equal(gallery.data.groups.reduce((sum, group) => sum + group.total, 0), care.songs.total - care.songs.authority, 'Vocal groups do not overlap');
    // The fixture must exercise both outcomes, or the checks above prove little.
    for (const [entity, key] of [['songs', 'artist'], ['albums', 'artist'], ['artists', 'referenced'], ['entries', 'mapped'], ['issues', 'resolved']]) {
      assert.ok(care[entity][key] > 0 && care[entity][key] < care[entity].total, `${entity}.${key} is partial in the fixture`);
    }
    assert.equal((await get('/api/v1/stats', { language: 'english' })).data.played.plays.songs[1].title, 'English Song');
    // Release year details: move two songs out of 2024 so years have neighbours; songs 1–3 carry plays.
    await fixture.pool.query("UPDATE songs SET release_date = '2020-05-06' WHERE song_id = 4; UPDATE songs SET release_date = '2031-01-01' WHERE song_id = 5; UPDATE songs SET release_date = '2024-01-01' WHERE song_id = 9; UPDATE songs SET audio = ' https://a.test/2.m4a ' WHERE song_id = 2");
    const year = (await get('/api/v1/stats/years/2024')).data;
    assert.equal(year.year, 2024);
    assert.equal(year.songs, 123);
    assert.equal(year.dated, 125);
    assert.equal(year.length_ms, 125 * 180000 + (125 * 126) / 2 - 180004 - 180005);
    assert.equal(year.plays, 29);
    assert.equal(year.albums, 1);
    assert.deepEqual([year.previous, year.next], [2020, 2031]);
    assert.deepEqual(ranks(year.artists, 'artist_id', 'songs'), [[1, 3], [3, 3], [2, 2]], 'Top artists count each song once, ties by ID');
    assert.deepEqual(ranks(year.albums_list, 'album_id', 'album_type', 'release_date', 'tracks'), [[1, 2, '2024-01-02', 1]]);
    assert.ok(year.albums_list[0].artists && year.albums_list[0].title);
    const edge = (await get('/api/v1/stats/years/2020')).data;
    assert.deepEqual([edge.songs, edge.albums, edge.previous, edge.next, edge.albums_list.length], [1, 0, null, 2024, 0]);
    // Songs page by release date, then ID, and cover the year exactly once.
    const pages = [];
    let after = 0;
    while (after !== null) {
      const page = (await get(`/api/v1/stats/years/2024/songs`, { after })).data;
      assert.equal(page.total, 123);
      assert.ok(page.rows.length <= 25);
      pages.push(...page.rows);
      after = page.nextCursor;
    }
    assert.equal(pages.length, 123);
    assert.equal(new Set(pages.map((row) => row.song_id)).size, 123);
    assert.deepEqual(pages.slice(0, 3).map((row) => row.song_id), [9, 1, 2], 'Earlier release dates come first');
    assert.deepEqual(pages.slice(1, 4).map((row) => [row.song_id, row.plays]), [[1, 9], [2, 20], [3, 0]]);
    assert.equal(pages[0].plays, null, 'Songs without a snapshot have no plays');
    assert.equal(pages[2].audio, 'https://a.test/2.m4a');
    assert.ok(pages.every((row) => !String(row.song_id).match(/^[45]$/)));
    for (const [route, status] of [['/api/v1/stats/years/1999', 404], ['/api/v1/stats/years/abc', 400], ['/api/v1/stats/years/12345', 400]]) {
      assert.equal((await get(route)).status, status, route);
    }
    assert.equal((await get('/api/v1/stats/years/2024/songs', { after: '-1' })).status, 400);
    assert.equal((await get('/api/v1/stats/years/2024/songs', { after: '500' })).data.rows.length, 0);
    assert.equal((await fixture.pool.query('SELECT count(*)::int AS n FROM change_log')).rows[0].n, before, 'Stats never writes the changelog');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await database.close(); await fixture.dispose();
  }
});
