/* Tools: on-demand, read-only analyses. The page has no details panel: options on top, results below. */
const portalToolsNumber = (value) => Number(value || 0).toLocaleString('en-US');
const portalToolsPlural = (count, word, words = `${word}s`) => `${portalToolsNumber(count)} ${count === 1 ? word : words}`;
const portalToolsChevron = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
// Match keys from src/tools.js MATCHES; "song" marks entries linked through a confirmed mapping.
const portalToolsMatches = [['authority', 'Apple Music artist ID', 'The song\'s artist IDs in the entry metadata match an artist\'s Apple Music authority.'], ['name', 'Artist name or alias', 'A credited name matches exactly one artist\'s title or alias, ignoring case. Names shared by several artists are skipped.']];
const portalToolsVia = { song: 'Mapped song', authority: 'Apple Music ID', name: 'Name' };
const portalToolsList = [{ key: 'entry-artists', title: 'Entries by artist', description: 'Finds the import entries that are by, or look like they are by, each artist in the library. Mapped entries use their song\'s artists; unmapped entries are matched from their metadata.' }];
let portalToolsResult = null; // the last run, kept while the page stays open
// Song authority link buttons (src/tools.js LINK_AUTHORITIES), in this order. Monochrome marks in the theme's text color.
const portalToolsAuthorityIcons = {
  1: ['Apple Music', '<svg viewBox="0 0 24 24" aria-hidden="true" class="is-filled"><path d="M16.4 12.7c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.2-2.8.9-3.5.9-.7 0-1.8-.8-3-.8-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 6.9 1.2 9.1.8 1.1 1.7 2.4 2.8 2.3 1.1 0 1.6-.7 2.9-.7 1.4 0 1.8.7 3 .7 1.3 0 2-1.1 2.8-2.2.9-1.3 1.2-2.5 1.2-2.6 0 0-2.3-.9-2.2-3.7ZM14.2 5.8c.6-.8 1-1.8.9-2.8-.9 0-2 .6-2.6 1.4-.6.7-1.1 1.7-.9 2.7 1 .1 2-.5 2.6-1.3Z"/></svg>'],
  3: ['Spotify', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M7.5 9.6c3.2-1 6.6-.7 9.3.8M8 12.8c2.6-.8 5.3-.5 7.6.7M8.6 15.8c2-.5 4-.3 5.8.6"/></svg>'],
  4: ['SoundCloud', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 14v3M6 12v5M9 10v7M12 17V9.5a5 5 0 0 1 8.6 2.9A2.5 2.5 0 0 1 20 17Z"/></svg>'],
  5: ['YouTube Music', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path class="is-filled" d="m10 8.5 5.5 3.5-5.5 3.5Z"/></svg>'],
  7: ['Rate Your Music', '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="3"/><text x="12" y="14.6" text-anchor="middle">RYM</text></svg>']
};
// One link button per linkable authority code; the URL comes from the same builder as the detail panel (app.js).
function portalToolsAuthoritiesHtml(authorities = []) {
  const links = authorities.map((item) => {
    const icon = portalToolsAuthorityIcons[item.authority];
    // The URL builder keys on the authority's own name ("YouTube"), not the button label ("YouTube Music").
    const href = icon && getAuthorityUrl('song', { authority: PortalEnums.source_type?.[item.authority], code: item.code });
    if (!href) return '';
    const label = `${icon[0]}: ${item.code}`;
    return `<a class="tools-auth-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" aria-label="Open on ${escapeHtml(label)}" title="${escapeHtml(label)}">${icon[1]}</a>`;
  }).filter(Boolean);
  return links.length ? `<span class="tools-auth">${links.join('')}</span>` : '';
}

// Saved choices: which tool, which matches, and the result filters.
function portalToolsPrefs() {
  const saved = portalPreferences.views.tools;
  const value = saved && typeof saved === 'object' ? saved : {};
  const keys = portalToolsMatches.map(([key]) => key);
  return {
    tool: portalToolsList.some((tool) => tool.key === value.tool) ? value.tool : portalToolsList[0].key,
    match: Array.isArray(value.match) ? keys.filter((key) => value.match.includes(key)) : keys,
    unmappedOnly: value.unmappedOnly === true,
    filter: typeof value.filter === 'string' ? value.filter.slice(0, 200) : ''
  };
}
function portalToolsSavePrefs(change) {
  portalPreferences.views.tools = { ...portalToolsPrefs(), ...change };
  portalSave();
}

function portalToolsOptionsHtml(prefs, running = false) {
  const tool = portalToolsList.find((item) => item.key === prefs.tool);
  const picker = `<div class="tools-picker" role="group" aria-label="Tool">${portalToolsList.map((item) => `<button type="button" class="tools-pick" data-tools-pick="${item.key}" aria-pressed="${item.key === tool.key}">${escapeHtml(item.title)}</button>`).join('')}</div>`;
  const matches = portalToolsMatches.map(([key, label, hint]) => `<label class="tools-check"><input type="checkbox" data-tools-match="${key}" aria-labelledby="tools-match-${key}" aria-describedby="tools-match-${key}-hint" ${prefs.match.includes(key) ? 'checked' : ''}><span><span class="tools-check-label" id="tools-match-${key}">${escapeHtml(label)}</span><span class="tools-check-hint" id="tools-match-${key}-hint">${escapeHtml(hint)}</span></span></label>`).join('');
  return `<section class="tools-panel" aria-labelledby="tools-options-title">${picker}
    <div class="tools-options"><h2 id="tools-options-title">${escapeHtml(tool.title)}</h2><p class="tools-description">${escapeHtml(tool.description)}</p>
      <fieldset class="tools-fieldset"><legend>Match unmapped entries by</legend>${matches}</fieldset>
      <div class="tools-run"><button type="button" class="primary-btn" data-tools-run ${running ? 'disabled' : ''}>${running ? 'Running…' : 'Run'}</button><span class="tools-run-note">Read-only. Nothing in the library changes.</span></div>
    </div></section>`;
}

function portalToolsVisible(data, prefs) {
  const needle = prefs.filter.trim().toLowerCase();
  return data.artists.filter((artist) => (!prefs.unmappedOnly || artist.unmapped) && (!needle || artist.title.toLowerCase().includes(needle)));
}
function portalToolsArtistsHtml(data, prefs) {
  const visible = portalToolsVisible(data, prefs);
  if (!visible.length) return '<p class="tools-empty">No artists match these filters.</p>';
  return `<ul class="tools-artists">${visible.map((artist) => `<li><details class="tools-artist" data-tools-artist="${artist.id}"><summary><span class="tools-chevron">${portalToolsChevron}</span><span class="tools-artist-name">${escapeHtml(artist.title)}</span><span class="tools-artist-counts"><span class="tools-artist-total">${portalToolsPlural(artist.total, 'entry', 'entries')}</span>${artist.unmapped ? `<span class="tools-unmapped-count">${portalToolsNumber(artist.unmapped)} unmapped</span>` : ''}</span></summary><div class="tools-artist-body"></div></details></li>`).join('')}</ul>`;
}
// Play/pause for an entry with a preview track: a mapped entry's song preview, or an unmapped Apple Music entry's own
// preview link (src/tools.js entryAudio). Other rows get an empty cell so the columns line up.
// The ring button and the one-at-a-time list player are shared with the tables (app.js toggleListAudio).
const portalToolsEntryName = (entry) => entry.title || `entry ${entry.id}`;
function portalToolsPlayButton(entry) {
  if (!entry.audio) return '';
  return renderRingPlayButton(listAudioLabel('idle', portalToolsEntryName(entry)), `data-tools-play="${entry.id}"`, 'tools-play is-small');
}
function portalToggleToolsAudio(button, entry) {
  toggleListAudio(button, entry.audio, portalToolsEntryName(entry));
}

// Entries of one artist, by entry ID; unmapped rows are highlighted and tagged so the state is not color-only.
function portalToolsEntriesHtml(artist) {
  const source = (type) => escapeHtml(PortalEnums.source_type?.[type] || `Type ${type}`);
  const rows = artist.entries.map((entry) => `<tr class="${entry.mapped ? '' : 'is-unmapped'}"><td class="tools-play-cell">${portalToolsPlayButton(entry)}</td><td><button type="button" class="tools-link" data-tools-entry="${entry.id}" aria-label="Open entry ${entry.id}">${entry.id}</button></td><td>${portalToolsGroupsHtml(entry.group_ids)}</td><td>${escapeHtml(entry.title || '-')}</td><td>${escapeHtml(entry.artist || '-')}</td><td>${escapeHtml(entry.album || '-')}</td><td>${source(entry.source_type)}</td><td>${entry.mapped ? '' : '<span class="visually-hidden">Unmapped: </span>'}${entry.via.map((via) => escapeHtml(portalToolsVia[via] || via)).join(', ')}</td><td>${portalToolsAuthoritiesHtml(entry.authorities)}</td></tr>`).join('');
  return `<div class="tools-artist-actions"><button type="button" class="tools-link" data-tools-open-artist="${artist.id}">Open artist${portalToolsChevron}</button></div>
    <div class="tools-table-wrap"><table class="tools-entry-table"><thead><tr><th scope="col" class="tools-play-cell"><span class="visually-hidden">Preview</span></th><th scope="col">Entry ID</th><th scope="col">Group ID</th><th scope="col">Title</th><th scope="col">Artist</th><th scope="col">Album</th><th scope="col">Source</th><th scope="col">Match</th><th scope="col">Authorities</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
// Links to the entry's mapping groups, like the Entry ID link; an entry in no group shows a dash.
function portalToolsGroupsHtml(ids) {
  const list = (Array.isArray(ids) ? ids : []).filter((id) => Number.isInteger(id) && id > 0);
  return list.length ? list.map((id) => `<button type="button" class="tools-link" data-tools-group="${id}" aria-label="Open entry group ${id}">${id}</button>`).join(', ') : '-';
}
function portalToolsResultsHtml(prefs) {
  if (!portalToolsResult) return '<section class="tools-results" aria-labelledby="tools-results-title"><h2 id="tools-results-title">Results</h2><p class="tools-empty">Choose the options above and select Run.</p></section>';
  const { data, ranAt } = portalToolsResult;
  const s = data.summary;
  const matched = data.match.length ? `${portalToolsNumber(s.matchedUnmapped)} of ${portalToolsPlural(s.unmapped, 'unmapped entry', 'unmapped entries')} matched by ${data.match.map((key) => portalToolsVia[key].toLowerCase()).join(' or ')}` : 'unmapped entries not matched';
  return `<section class="tools-results" aria-labelledby="tools-results-title"><div class="tools-results-head"><h2 id="tools-results-title">Results</h2><span class="tools-results-time">Run at ${escapeHtml(ranAt)}</span></div>
    <p class="tools-summary">${portalToolsPlural(s.artists, 'artist')} across ${portalToolsPlural(s.entries, 'entry', 'entries')}: ${portalToolsNumber(s.mapped)} mapped, ${matched}. Artists are sorted by entry count.</p>
    <div class="tools-filters"><input type="search" data-tools-filter placeholder="Filter artists" aria-label="Filter artists" value="${escapeHtml(prefs.filter)}"><label class="tools-check is-inline"><input type="checkbox" data-tools-unmapped aria-labelledby="tools-unmapped-label" ${prefs.unmappedOnly ? 'checked' : ''}><span class="tools-check-label" id="tools-unmapped-label">Only artists with unmapped entries</span></label></div>
    <div data-tools-artists>${portalToolsArtistsHtml(data, prefs)}</div></section>`;
}
function portalToolsHtml(prefs = portalToolsPrefs(), running = false) {
  return `<div class="tools">${portalToolsOptionsHtml(prefs, running)}${portalToolsResultsHtml(prefs)}</div>`;
}

function portalToolsBindArtists(root) {
  root.querySelectorAll('[data-tools-artist]').forEach((details) => details.addEventListener('toggle', () => {
    const body = details.querySelector('.tools-artist-body');
    if (!details.open && listAudioPlayer && details.contains(listAudioPlayer.button)) stopListAudio(); // no hidden playback
    if (!details.open || body.childElementCount) return; // entries render on first expand only
    const artist = portalToolsResult.data.artists.find((item) => String(item.id) === details.dataset.toolsArtist);
    body.innerHTML = portalToolsEntriesHtml(artist);
    body.querySelectorAll('[data-tools-play]').forEach((button) => button.onclick = () => portalToggleToolsAudio(button, artist.entries.find((entry) => String(entry.id) === button.dataset.toolsPlay)));
    body.querySelectorAll('[data-tools-group]').forEach((button) => button.onclick = () => openEntryGroupRow(Number(button.dataset.toolsGroup)).catch(portalError));
    body.querySelectorAll('[data-tools-entry]').forEach((button) => button.onclick = () => portalOpenRecord('entries', Number(button.dataset.toolsEntry)).catch(portalError));
    body.querySelector('[data-tools-open-artist]').onclick = () => portalOpenRecord('artists', artist.id).catch(portalError);
  }));
}
function portalToolsRenderArtists(root) {
  const list = root.querySelector('[data-tools-artists]');
  if (!list) return;
  stopListAudio(); // the rows, and their buttons, are rebuilt
  list.innerHTML = portalToolsArtistsHtml(portalToolsResult.data, portalToolsPrefs());
  portalToolsBindArtists(list);
}
function portalBindTools(root) {
  root.querySelectorAll('[data-tools-pick]').forEach((button) => button.onclick = () => { portalToolsSavePrefs({ tool: button.dataset.toolsPick }); portalLoadTools(portalRequest); });
  root.querySelectorAll('[data-tools-match]').forEach((input) => input.onchange = () => portalToolsSavePrefs({ match: [...root.querySelectorAll('[data-tools-match]:checked')].map((item) => item.dataset.toolsMatch) }));
  root.querySelector('[data-tools-run]').onclick = () => portalRunTool().catch(portalError);
  const filter = root.querySelector('[data-tools-filter]');
  if (filter) filter.oninput = () => { portalToolsSavePrefs({ filter: filter.value }); portalToolsRenderArtists(root); };
  const unmapped = root.querySelector('[data-tools-unmapped]');
  if (unmapped) unmapped.onchange = () => { portalToolsSavePrefs({ unmappedOnly: unmapped.checked }); portalToolsRenderArtists(root); };
  portalToolsBindArtists(root);
}

async function portalRunTool() {
  const request = portalRequest;
  const prefs = portalToolsPrefs();
  const results = $('results');
  stopListAudio();
  results.innerHTML = portalToolsHtml(prefs, true);
  let data;
  try {
    data = await fetchJson(`/api/v1/tools/${prefs.tool}?${new URLSearchParams({ match: prefs.match.join(',') })}`);
  } finally {
    if (request === portalRequest && portalResource === 'tools' && !data) { results.innerHTML = portalToolsHtml(prefs); portalBindTools(results); }
  }
  if (request !== portalRequest || portalResource !== 'tools') return;
  portalToolsResult = { tool: prefs.tool, data, ranAt: new Date().toLocaleString('en-CA', { hour12: false }).replace(',', '') };
  results.innerHTML = portalToolsHtml(prefs);
  portalBindTools(results);
  results.querySelector('.tools-results')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
function portalLoadTools(request) {
  if (request !== portalRequest) return;
  portalPreferences.view = 'tools';
  state.currentView = { type: 'tools', key: 'tools', label: 'Tools' };
  const prefs = portalToolsPrefs();
  if (portalToolsResult && portalToolsResult.tool !== prefs.tool) portalToolsResult = null;
  $('results').innerHTML = portalToolsHtml(prefs);
  portalBindTools($('results'));
  renderSidebar(); portalSave();
}
