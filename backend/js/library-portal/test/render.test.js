const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const PortalModel = require('../public/js/portal-model');

function renderer(globals = {}) {
  const context = vm.createContext({ PortalModel, URLSearchParams, setTimeout, clearTimeout, fetch: () => { throw new Error('Unexpected network call'); }, ...globals });
  for (const file of ['js/app-config.js', 'js/api-client.js', 'app.js', 'js/merge-preview.js', 'js/album-merge-ui.js', 'js/country-ui.js']) {
    let source = fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
    if (file === 'app.js') {
      const marker = "$('login-form').addEventListener('submit', handleLogin);";
      assert.equal(source.split(marker).length, 2, 'Review DOM startup boundary');
      source = source.slice(0, source.indexOf(marker));
    }
    vm.runInContext(source, context, { filename: file });
  }
  return (source) => vm.runInContext(source, context);
}

test('Gallery Album and Song use shared filters and retain separate mode preferences', async () => {
  const run = renderer({ PortalGallery: require('../public/js/gallery-model'), PortalEnums: require('../src/enums.json') });
  run(fs.readFileSync(path.join(__dirname, '../public/js/gallery-ui.js'), 'utf8'));
  run(`var applied; portalNavigate = async (view, prefs) => { applied = {view, prefs}; };
    portalFilter = (options) => options;
    var prefs = portalGalleryPrefs({mode:'albums',groupBy:'year',sorts:{songs:[{field:'duration',direction:'desc'}]},filtersByMode:{albums:[{field:'album_type',value:'2'}],songs:[{field:'genre_tag',value:'3'}]}});
    var dialog = portalGallerySort(prefs);`);
  assert.equal(run('dialog.resource'), 'albums');
  assert.equal(run('dialog.prefs.filters[0].field'), 'album_type');
  await run("dialog.onApply({filters:[{field:'title',operator:'contains',value:'Test'}],sort:[{field:'release_date',direction:'desc'}]})");
  assert.equal(run('applied.view'), 'gallery');
  assert.equal(run('applied.prefs.filtersByMode.songs[0].field'), 'genre_tag');
  assert.equal(run('applied.prefs.sorts.songs[0].field'), 'duration');
  run("var restored = PortalModel.restore({version:'1.3',views:{gallery:applied.prefs}}); var songPrefs = portalGalleryPrefs({...restored.views.gallery,mode:'songs'});");
  assert.equal(run('portalGallerySort(songPrefs).resource'), 'songs');
  assert.equal(JSON.parse(new URLSearchParams(run('portalGalleryUrl(songPrefs, {group:"4",page:2})').split('?')[1]).get('filters'))[0].field, 'genre_tag');
  assert.equal(run('portalGalleryPrefs(restored.views.gallery).filters[0].value'), 'Test');
});

test('Name-only artist preview remains editable and clears its blocker after selecting or creating an artist', () => {
  const run = renderer();
  run(`var nameOnlyPreview = {
    errors: ['Song artists contains a missing or invalid artist ID. Select an existing artist or enable Create artist.'],
    song: { titles: [{locale:1,title:'Song',fallback:true}], artists: [{artistId:null,title:'New name',titles:[{locale:1,title:'New name',fallback:true}],authorities:[]}] }
  }`);
  assert.equal(run('getVisiblePreviewErrors(nameOnlyPreview).length'), 1);
  const html = run('renderSongPreviewArtistDetail(nameOnlyPreview.song.artists[0],0)');
  assert.match(html, /Create artist/);
  assert.match(html, /value="New name"/);
  run('nameOnlyPreview.song.artists[0].createMissing = true');
  assert.equal(run('getVisiblePreviewErrors(nameOnlyPreview).length'), 0);
  run('nameOnlyPreview.song.artists[0].createMissing = false; nameOnlyPreview.song.artists[0].artistId = 1');
  assert.equal(run('getVisiblePreviewErrors(nameOnlyPreview).length'), 0);
});

test('Entry Group Status renders five choices and restores the selected filter', () => {
  const run = renderer();
  run(fs.readFileSync(path.join(__dirname, '../public/js/portal-enums.js'), 'utf8'));
  assert.deepEqual(JSON.parse(run('JSON.stringify(PortalEnums.groupStatus)')), require('../src/enums.json').groupStatus);
  const ui = fs.readFileSync(path.join(__dirname, '../public/js/portal-ui.js'), 'utf8');
  run(ui.slice(ui.indexOf('function portalRuleHtml('), ui.indexOf('function portalFilter(')));
  for (const value of ['CONFIRMED', 'PENDING', 'REJECTED', 'MAPPED', 'UNMAPPED']) {
    run(`var saved = PortalModel.restore({version:'1.3',views:{entries:{filters:[{field:'group_status',value:'${value}'}]}}})`);
    const html = run("portalRuleHtml(saved.views.entries.filters[0],0,false,'entries')");
    assert.match(html, /value="group_status" selected>Group Status/);
    assert.match(html, new RegExp(`value="${value}" selected`));
    for (const label of ['Confirmed', 'Pending', 'Rejected', 'Mapped', 'Unmapped']) assert.ok(html.includes(`>${label}</option>`));
  }
  assert.doesNotMatch(run("portalRuleHtml({},0,false,'songs')"), /Group Status/);
});

test('Missing filter renders its own options, restores the saved one and is not sortable', () => {
  const run = renderer();
  run(fs.readFileSync(path.join(__dirname, '../public/js/portal-enums.js'), 'utf8'));
  const ui = fs.readFileSync(path.join(__dirname, '../public/js/portal-ui.js'), 'utf8');
  run(ui.slice(ui.indexOf('function portalRuleHtml('), ui.indexOf('function portalFilter(')));
  const html = run("portalRuleHtml({ field: 'missing', operator: 'eq', value: 'release_date' }, 0, false, 'albums')");
  assert.match(html, /<option value="missing" selected>Missing<\/option>/);
  assert.match(html, /<select data-value>/, 'A dropdown, read like an enum (operator eq)');
  assert.match(html, /value="release_date" selected>Release date<\/option>/);
  for (const label of ['Authority', 'Artist (not compilations)', 'Tracks', 'Artwork']) assert.ok(html.includes(`>${label}</option>`), label);
  assert.ok(!html.includes('data-operator'), 'No operator choice');
  assert.match(run("portalRuleHtml({ field: 'missing' }, 0, false, 'songs')"), /value="authority" selected>Authority<\/option>/, 'First option by default');
  assert.match(run("portalRuleHtml({ field: 'missing' }, 0, false, 'entries')"), />Confirmed mapping<\/option>/);
  // Sorting lists neither relations nor Missing.
  for (const resource of ['songs', 'albums', 'artists', 'countries', 'entries', 'entry-groups']) {
    assert.doesNotMatch(run(`portalRuleHtml({}, 0, true, '${resource}')`), /value="missing"/, resource);
  }
  for (const resource of ['mappings', 'issues', 'sources', 'history']) assert.doesNotMatch(run(`portalRuleHtml({}, 0, false, '${resource}')`), /value="missing"/, resource);
});

test('Gallery artist count sort controls render and retain saved per-mode choices', () => {
  const run = renderer({ PortalGallery: require('../public/js/gallery-model'), PortalEnums: require('../src/enums.json') });
  const ui = fs.readFileSync(path.join(__dirname, '../public/js/portal-ui.js'), 'utf8');
  run(ui.slice(ui.indexOf('function portalRuleHtml('), ui.indexOf('function portalFilter(')));
  run(fs.readFileSync(path.join(__dirname, '../public/js/gallery-ui.js'), 'utf8'));
  for (const field of ['track_count', 'album_count']) {
    const html = run(`portalRuleHtml({field:'${field}',direction:'desc'},0,true,'artists',PortalGallery.sortFields.artists)`);
    assert.match(html, new RegExp(`value="${field}" selected`));
    assert.match(html, /Track Count/); assert.match(html, /Album Count/);
    assert.match(html, /value="desc" selected/);
    run(`var saved = PortalModel.restore({version:'1.3',views:{gallery:{mode:'artists',sorts:{artists:[{field:'${field}',direction:'desc'}]}}}})`);
    assert.equal(run('portalGalleryPrefs(saved.views.gallery).sort[0].field'), field);
    assert.equal(run("portalGalleryPrefs({...saved.views.gallery,mode:'songs'}).sort.length"), 0);
  }
  assert.match(run("portalRuleHtml({},0,true,'artists')"), /Track Count/);
  assert.match(run("portalRuleHtml({},0,true,'artists')"), /Album Count/);
  assert.doesNotMatch(run("portalRuleHtml({},0,false,'artists')"), /Track Count|Album Count/);
  for (const field of ['track_count', 'album_count']) {
    assert.match(run(`portalRuleHtml({field:'${field}',direction:'desc'},0,true,'artists')`), new RegExp(`value="${field}" selected`));
    assert.equal(run(`PortalModel.restore({version:'1.3',views:{artists:{sort:[{field:'${field}',direction:'desc'}]}}}).views.artists.sort[0].field`), field);
  }
});

test('Country rows use text IDs and artist Location uses authority layout with escaped links', () => {
  const run = renderer();
  assert.match(run("state.table.key = 'country'; state.table.columns = ['country_code','title']; state.rows = [{country_code:'TW',title:'Taiwan'}]; renderTableDataTable()"), /data-id="TW"/);
  const html = run("renderArtistLocations([{relation:0,countryCode:'TW',title:'<Taiwan>'},{relation:1,countryCode:'TW',title:'Taiwan'}])");
  assert.match(html, /authority-row/); assert.match(html, /Based in/); assert.match(html, /From/);
  assert.match(html, /data-country-code="TW"/); assert.match(html, /&lt;Taiwan&gt;/);
  const form = run("renderArtistEditForm({titles:[],countries:[{countryCode:''},{relation:0,countryCode:'TW'},{relation:1,countryCode:'JP'}]})");
  assert.ok(form.indexOf('<h3>Location') < form.indexOf('<h3>Artist Tag'));
  assert.match(form, /data-country-code[^>]*value="TW"/); assert.match(form, /Add Location/);
  assert.ok(form.indexOf('value="JP"') < form.indexOf('value="TW"'));
  assert.ok(form.indexOf('value="TW"') < form.indexOf('placeholder="Country code" value=""'));
  assert.match(form, /data-preview-search="country"[\s\S]*data-country-relation[\s\S]*<input type="text" data-country-code/);
});

test('Artist location filters and sorts render in both views, with Gallery preferences isolated by mode', () => {
  const run = renderer({ PortalGallery: require('../public/js/gallery-model'), PortalEnums: require('../src/enums.json') });
  const ui = fs.readFileSync(path.join(__dirname, '../public/js/portal-ui.js'), 'utf8');
  run(ui.slice(ui.indexOf('function portalRuleHtml('), ui.indexOf('function portalFilter(')));
  run(fs.readFileSync(path.join(__dirname, '../public/js/gallery-ui.js'), 'utf8'));
  for (const field of ['based_in', 'country_from', 'location']) {
    for (const sorting of [false, true]) assert.match(run(`portalRuleHtml({field:'${field}'},0,${sorting},'artists',PortalGallery.sortFields.artists)`), new RegExp(`value="${field}" selected`));
  }
  run("var prefs = portalGalleryPrefs({mode:'artists',groupBy:'location',filtersByMode:{artists:[{field:'location',operator:'is',value:'TW'}]}})");
  assert.equal(run('prefs.filters[0].value'), 'TW');
  assert.equal(run("portalGalleryPrefs({...prefs,mode:'songs'}).filters.length"), 0);
  assert.equal(run("portalGalleryPrefs({...prefs,mode:'albums'}).groupBy"), 'locale');
  assert.equal(JSON.parse(new URLSearchParams(run('portalGalleryUrl(prefs)').split('?')[1]).get('filters'))[0].field, 'location');
});

test('Entry Group canonical ID renders a song link and binds navigation; missing IDs remain plain', () => {
  const content = { innerHTML: '', addEventListener: () => {} };
  const run = renderer({ document: { getElementById: () => content } });
  run(`portalShowDetailPane = () => {};
    renderGroupStatusEditor = renderEntryGroupEntries = renderEntryGroupIssues = () => '';
    bindGroupStatusEditor = bindEntryGroupIssueLinks = bindEntryLinks = updateGroupSelectionUi = () => {};
    var songLinksBound = 0; bindSongLinks = () => { songLinksBound++; };
    var group = {groupId:1,canonicalSongId:12,confidence:null,entries:[],issues:[],details:{}};
    showEntryGroupDetail(group);`);
  assert.match(content.innerHTML, /Canonical Song ID[\s\S]*data-song-id="12">12<\/button>/);
  assert.equal(run('songLinksBound'), 1);
  run('showEntryGroupDetail({...group,canonicalSongId:null})');
  assert.doesNotMatch(content.innerHTML, /data-song-id=/);
});

test('Song artist roles stay inside the clickable row and escape untrusted titles', () => {
  const run = renderer();
  const html = run("renderArtistLinks([{artist_id: 1, title: '<main>', role: 0}, {artist_id: 2, title: 'Guest', role: 1}], true)");
  assert.match(html, /&lt;main&gt;/); assert.doesNotMatch(html, /<main>/);
  assert.equal((html.match(/class="artist-role"/g) || []).length, 1);
  assert.match(html, /data-artist-id="2"[\s\S]*class="artist-role">featured<\/span>[\s\S]*<\/button>/);
  const songCard = run("renderArtistSongSection([{song_id: 1, title: 'Song', role: 1, duration: 254000, release_date: '2016-10-20'}])");
  assert.match(songCard, /Featured · 4:14 · 2016-10-20/);
  assert.doesNotMatch(songCard, /DBRole:/);
});

test('Compilation allows no artists but validates explicitly added nested artists', () => {
  const run = renderer();
  run("var nestedPreview = { song: { titles: [{locale: 1, title: 'Song', fallback: true}], albums: [{albumType: 3, albumId: 1, artists: []}] } }");
  assert.equal(run('getPreviewValidationErrors(nestedPreview).length'), 0);
  run('nestedPreview.song.albums[0].artists.push({createMissing: true, titles: []})');
  assert.match(run('getPreviewValidationErrors(nestedPreview).join()'), /New Artist must have at least one title/);
  run("nestedPreview.song.albums[0].artists[0].titles = [{locale: 1, title: 'Album artist', fallback: true}]");
  assert.equal(run('getPreviewValidationErrors(nestedPreview).length'), 0);
});

test('Linked songs expose a separate audio control only when audio is available', () => {
  const run = renderer();
  for (const render of ['renderArtistSongSection', 'renderAlbumTrackSection']) {
    const html = run(`${render}([{song_id:1,title:'Audio song',audio:'audio?a=1&b=2'}, {song_id:2,title:'Silent song',audio:' '}])`);
    assert.equal((html.match(/data-detail-audio-toggle/g) || []).length, 1);
    assert.match(html, /data-audio-url="audio\?a=1&amp;b=2"/);
    assert.match(html, /class="detail-mini-card detail-song-card"/);
    assert.match(html, /class="song-link"[^>]*>Audio song<\/button>/);
  }
});

test('Album detail offers merge and the preview escapes names and exposes conflicts', () => {
  const run = renderer();
  assert.match(run("renderDetailHeader('album', {id: 2})"), /data-merge-album="2"/);
  const html = run(`renderAlbumMergePreview({sourceAlbum:{id:2,title:'<source>'},targetAlbum:{id:1,title:'Target'},
    conflicts:['Conflict <track>'],warnings:['Keep target'],fields:{disc_count:2},titles:[],artists:[],authorities:[],tracks:[],trackCounts:[]})`);
  assert.match(html, /&lt;source&gt;/); assert.match(html, /Conflict &lt;track&gt;/);
  assert.match(html, /→ Album 1/);
});

test('Merge details show primary titles, additions, duplicates and conflicts without links or truncating aliases', () => {
  const run = renderer();
  const html = run(`renderArtistMergePreview({sourceArtist:{id:2,title:'iu'},targetArtist:{id:1,title:'IU'},
    display:{titles:[{locale:2,title:'IU',fallback:true}],aliases:[
      ...Array.from({length:13},(_,i)=>({alias:'Alias '+i,action:'keep'})),
      {alias:'New name',source:'title',locale:'zh-Hant',action:'add'},
      {alias:'iu',source:'alias',action:'skip-duplicate'}],
    authorities:[{authority:1,code:'new-code',action:'add'},{authority:5,code:'@duplicate',action:'skip-duplicate'}],
    relations:[{id:4,title:'Label',relation_to_ref:1,direction:'outgoing',action:'add'},
      {id:4,title:'Label',relation_to_ref:1,direction:'outgoing',action:'skip-duplicate'}]},references:{albums:[],songs:[]}})`);
  assert.match(html, /detail-locale-code detail-locale-fallback">en/);
  assert.match(html, /merge-added">New name/); assert.match(html, /from zh-Hant title/);
  assert.match(html, /merge-duplicate">iu/); assert.match(html, /Alias 12/);
  assert.match(html, /Apple Music/); assert.doesNotMatch(html, /<a\b/);
  assert.match(html, /Has member: None/); assert.match(html, /merge-duplicate">4 \(Label\)/);
  const album = run(`renderAlbumMergePreview({sourceAlbum:{id:2,title:'A'},targetAlbum:{id:1,title:'B'},conflicts:[],display:{
    titles:[{locale:64,title:'A',action:'conflict'},{locale:64,title:'B',action:'conflict'},{locale:2,title:'B',action:'skip-duplicate'}],
    artists:[{artist_id:4,title:'Name',action:'skip-duplicate'}],trackCounts:[{disc_number:1,track_count:13,action:'add'}],
    tracks:[{song_id:3,title:'Song',disc_number:1,track_number:4,action:'move'}]}})`);
  assert.equal((album.match(/merge-conflict/g) || []).length, 2);
  assert.match(album, /merge-added">Disc 1: 13/); assert.match(album, /merge-note">1.4/);
  assert.match(album, /merge-duplicate">4 \(Name\)/);
  assert.equal(run("getArtistMergeStatus({}).message"), 'Run Preview Merge to review the exact changes before completing.');
});

test('Actual song table renders locale order instead of its numeric bitmask', () => {
  const run = renderer();
  const html = run("state.table.key = 'song'; state.table.columns = ['song_id', 'locale']; state.rows = [{song_id: 1, locale: 32770, locales: [{locale: 2, isPrimary: false}, {locale: 32768, isPrimary: true}]}]; renderTableDataTable()");
  assert.match(html, /zh-Hant; en/); assert.doesNotMatch(html, />\s*32770\s*</);
});

test('Flag None is exclusive and high bits survive rendering', () => {
  const run = renderer();
  assert.equal(run("getFlagSummary({'0': 'None', '1': 'A', '1099511627776': 'High'}, '1099511627777')"), 'A, High');
  assert.equal(run("getFlagSummary({'0': 'None', '1': 'A'}, '0')"), 'None');
  assert.match(run("renderFlagDropdown({'0': 'None', '1': 'A'}, '1', '')"), /value="0" >[\s\S]*value="1" checked/);
});

test('Tap BPM averages intervals and retains results through an idle reset', () => {
  let state = PortalModel.tapBpm(null, 0);
  assert.equal(state.bpm, null);
  state = PortalModel.tapBpm(state, 500);
  assert.equal(state.bpm, 120);
  state = PortalModel.tapBpm(state, 1500);
  assert.equal(state.bpm, 80);
  state = PortalModel.tapBpm(state, 3500);
  assert.equal(state.taps.length, 4, 'Exactly two seconds continues the sequence');
  state = PortalModel.tapBpm(state, 5501);
  assert.equal(state.taps.length, 1);
  assert.equal(state.bpm, 51);
  state = PortalModel.tapBpm(state, 6001);
  assert.equal(state.bpm, 120);
  assert.equal(PortalModel.tapBpm(state, 6001).bpm, 120);
  assert.equal(PortalModel.tapBpm(null, 7000).bpm, null);
});

test('Timestamps use local 24-hour time and date-only values remain dates', () => {
  const run = renderer();
  assert.equal(run("formatDate(new Date(2026, 0, 2, 3, 4, 5))"), '2026-01-02, 03:04:05');
  assert.equal(run("formatDate('2024-01-02')"), '2024-01-02');
  assert.equal(run('formatDate(null)'), '-');
});

test('Detail and editor audio are mutually exclusive, including delayed failures from replaced audio', async () => {
  const instances = [];
  class FakeAudio {
    constructor(url) { this.url = url; this.paused = true; this.listeners = {}; instances.push(this); }
    play() { this.paused = false; return new Promise((_resolve, reject) => { this.rejectPlay = reject; }); }
    pause() { this.paused = true; }
    addEventListener(name, listener) { this.listeners[name] = listener; }
  }
  const button = (container) => ({
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {},
    style: { setProperty() {} },
    querySelector: () => null,
    closest: () => container
  });
  const detailButton = button({ dataset: { audioUrl: 'song-a' }, querySelector: () => null });
  const linkedSongButton = button({ dataset: { audioUrl: 'song-c' }, querySelector: () => null });
  const input = { value: 'song-a' };
  const previewButton = button({ querySelector: () => input });
  const run = renderer({ Audio: FakeAudio, detailButton, previewButton, linkedSongButton });
  const playing = () => instances.filter((audio) => !audio.paused);

  run('toggleDetailAudio(detailButton)');
  assert.deepEqual(playing(), [instances[0]]);
  run('togglePreviewAudio(previewButton)');
  assert.deepEqual(playing(), [instances[1]], 'Editor stops detail even for the same URL');
  run('togglePreviewAudio(previewButton)');
  assert.equal(playing().length, 0, 'Clicking the active control pauses');
  run('togglePreviewAudio(previewButton)');
  assert.deepEqual(playing(), [instances[1]], 'Paused editor resumes without another audio instance');
  input.value = 'song-b';
  run('togglePreviewAudio(previewButton)');
  instances[1].listeners.error();
  instances[1].rejectPlay(new Error('Late playback failure'));
  await Promise.resolve();
  assert.deepEqual(playing(), [instances[2]], 'Old editor callbacks cannot stop the latest audio');
  run('toggleDetailAudio(detailButton)');
  instances[0].listeners.ended();
  instances[0].rejectPlay(new Error('Late playback failure'));
  await Promise.resolve();
  assert.deepEqual(playing(), [instances[3]], 'Detail stops editor and ignores callbacks from old detail audio');
  run('toggleDetailAudio(linkedSongButton)');
  assert.deepEqual(playing(), [instances[4]], 'Another song card stops the previous song');
  run('toggleDetailAudio(linkedSongButton)');
  assert.equal(playing().length, 0, 'Song card pauses');
  run('toggleDetailAudio(linkedSongButton)');
  assert.deepEqual(playing(), [instances[4]], 'Song card resumes');
  run('stopDetailAudio(); stopPreviewAudio()');
  assert.equal(playing().length, 0);
});
