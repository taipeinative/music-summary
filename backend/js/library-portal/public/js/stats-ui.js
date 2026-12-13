/* Stats: read-only library overview. Every mark uses the theme color so the page follows Settings. */
const portalStatsNumber = (value) => Number(value || 0).toLocaleString('en-US');
const portalStatsShare = (value, total) => (total > 0 ? `${Math.round((value / total) * 100)}%` : '0%');
const portalStatsPlural = (count, word) => `${portalStatsNumber(count)} ${count === 1 ? word : `${word}s`}`;
// Stats dimension → Gallery songs grouping (same keys as src/stats.js GROUPS).
const portalStatsGroups = { genres: 'genre', languages: 'locale', vocals: 'vocal', media: 'media' };
const portalStatsPlayed = { songs: 'Songs', artists: 'Artists', albums: 'Albums', genres: 'Genres', languages: 'Languages', vocals: 'Vocals', media: 'Media', countries: 'Countries' };
const portalStatsCounted = { artists: 'Artists', albums: 'Albums', genres: 'Genres', languages: 'Languages', vocals: 'Vocals', media: 'Media', countries: 'Countries' };
let portalStatsData = null;

// Under 100 h: "X h Y m"; under 365 d: "D d H h"; otherwise "Y y D.DD d" with 365-day years.
function portalStatsDuration(ms) {
  ms = Math.max(Number(ms || 0), 0);
  const minutes = Math.round(ms / 60000);
  if (minutes < 100 * 60) {
    const hours = Math.floor(minutes / 60);
    return hours ? `${hours} h ${minutes % 60} m` : `${minutes} m`;
  }
  const totalHours = Math.floor(ms / 3600000);
  const days = Math.floor(totalHours / 24);
  if (days < 365) return `${days} d ${totalHours % 24} h`;
  const years = Math.floor(days / 365);
  const rest = Math.floor(((ms / 86400000) - years * 365) * 100) / 100;
  return `${portalStatsNumber(years)} y ${rest.toFixed(2)} d`;
}
// Clean axis maximum: the smallest 1/2/5 × 10^k step that gives at most four intervals.
function portalStatsNiceMax(max) {
  if (max <= 0) return { max: 1, step: 1 };
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((value) => value >= raw);
  return { max: Math.ceil(max / step) * step, step };
}
// Card heads carry only the title (and a picker); explanations go in a plain note at the bottom.
function portalStatsCard(id, title, body, { note = '', wide = false, picker = '', tools = '' } = {}) {
  return `<section class="stats-card${wide ? ' stats-card-wide' : ''}" aria-labelledby="stats-${id}"><div class="stats-card-head"><h2 id="stats-${id}">${escapeHtml(title)}</h2>${picker}${tools}</div>${body}${note ? `<p class="stats-note" data-stats-note="${id}">${escapeHtml(note)}</p>` : ''}</section>`;
}
function portalStatsPicker(id, label, options, value) {
  return `<span class="stats-pick"><select data-stats-pick="${id}" aria-label="${escapeHtml(label)}">${Object.entries(options).map(([key, text]) => `<option value="${key}"${key === value ? ' selected' : ''}>${text.toLowerCase()}</option>`).join('')}</select></span>`;
}
// Length switch: weights each song by its duration, so the figures become time.
function portalStatsSwitch(kind, on) {
  return `<label class="stats-switch"><input type="checkbox" role="switch" data-stats-weight="${kind}"${on ? ' checked' : ''}><span class="stats-switch-track" aria-hidden="true"></span>By length</label>`;
}
function portalStatsEmpty(text) { return `<p class="stats-empty">${escapeHtml(text)}</p>`; }
function portalStatsSaved() {
  const saved = portalPreferences.views.stats;
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}
function portalStatsChoice(kind) {
  const value = portalStatsSaved()[kind];
  const options = kind === 'played' ? portalStatsPlayed : portalStatsCounted;
  return Object.hasOwn(options, value) ? value : 'artists';
}
const portalStatsWeighted = (kind) => portalStatsSaved()[`${kind}ByLength`] === true;
const portalStatsTitle = (kind, weighted) => (kind === 'played' ? (weighted ? 'Most listened' : 'Most played') : weighted ? 'Song durations by' : 'Song counts by');

// Ranked list: rank, avatar, title with a detail line, and the figure. Rows open a record or a Gallery group.
function portalStatsAvatar(row) {
  const artwork = row.artwork ? getArtworkUrl(row.artwork) : '';
  const fallback = row.icon ? `<svg viewBox="0 0 24 24" aria-hidden="true">${navIcons[row.icon]}</svg>` : `<span>${escapeHtml(row.badge || '')}</span>`;
  return `<span class="stats-avatar${row.round ? ' is-round' : ''}" aria-hidden="true">${fallback}${artwork ? `<img src="${escapeHtml(artwork)}" alt="" loading="lazy">` : ''}</span>`;
}
function portalStatsRanking(rows, unit, weighted = false) {
  if (!rows.length) return portalStatsEmpty('No data yet');
  const figure = (value) => (weighted ? portalStatsDuration(value) : portalStatsNumber(value));
  return `<ol class="stats-rank" style="--rows: ${Math.ceil(rows.length / 2)}">${rows.map((row, index) => {
    const label = `${index + 1}. ${row.label}${row.sub ? `, ${row.sub}` : ''}: ${weighted ? figure(row.value) : portalStatsPlural(row.value, unit)}`;
    const inner = `<span class="stats-rank-num">${index + 1}</span>${portalStatsAvatar(row)}<span class="stats-rank-name"><span class="stats-rank-title" title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</span>${row.sub ? `<span class="stats-rank-sub" title="${escapeHtml(row.sub)}">${escapeHtml(row.sub)}</span>` : ''}</span><span class="stats-rank-value">${figure(row.value)}</span>`;
    return `<li>${row.open ? `<button type="button" class="stats-rank-row" data-stats-open="${escapeHtml(row.open)}" aria-label="${escapeHtml(label)}">${inner}</button>` : `<div class="stats-rank-row" role="group" aria-label="${escapeHtml(label)}">${inner}</div>`}</li>`;
  }).join('')}</ol>`;
}
const portalStatsInitials = (label) => String(label || '?').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').slice(0, 2).map((word) => [...word][0]).join('').toUpperCase() || '?';
function portalStatsGroupRow(dimension, row, sub) {
  return { open: `group:${portalStatsGroups[dimension]}:${row.key}`, label: row.label, sub, value: row.value, badge: portalStatsInitials(row.label) };
}
function portalStatsCountryRow(row, sub) {
  return { open: `country:${row.id}`, label: row.title || row.id, sub, value: row.value, badge: row.id };
}
function portalStatsPlayedRows(data, dimension, weighted = false) {
  const rows = data.played[weighted ? 'time' : 'plays'][dimension] || [];
  const songs = (row) => portalStatsPlural(row.songs, 'song');
  if (dimension === 'songs') return rows.map((row) => ({ open: `song:${row.id}`, label: row.title || `Song ${row.id}`, sub: row.sub, value: row.value, artwork: row.artwork, icon: 'songs' }));
  if (dimension === 'artists') return rows.map((row) => ({ open: `artist:${row.id}`, label: row.title || `Artist ${row.id}`, sub: songs(row), value: row.value, artwork: row.artwork, icon: 'artists', round: true }));
  if (dimension === 'albums') return rows.map((row) => ({ open: `album:${row.id}`, label: row.title || `Album ${row.id}`, sub: [row.sub, songs(row)].filter(Boolean).join(' · '), value: row.value, artwork: row.artwork, icon: 'albums' }));
  if (dimension === 'countries') return rows.map((row) => portalStatsCountryRow(row, songs(row)));
  return rows.map((row) => portalStatsGroupRow(dimension, row, songs(row)));
}
function portalStatsCountedRows(data, dimension, weighted = false) {
  const rows = data.counts[weighted ? 'time' : 'songs'][dimension] || [];
  if (dimension === 'artists') return rows.map((row) => ({ open: `artist:${row.id}`, label: row.title || `Artist ${row.id}`, sub: portalStatsPlural(row.albums, 'album'), value: row.value, artwork: row.artwork, icon: 'artists', round: true }));
  if (dimension === 'albums') return rows.map((row) => ({ open: `album:${row.id}`, label: row.title || `Album ${row.id}`, sub: row.sub, value: row.value, artwork: row.artwork, icon: 'albums' }));
  if (dimension === 'countries') return rows.map((row) => portalStatsCountryRow(row, portalStatsPlural(row.artists, 'artist')));
  const whole = weighted ? data.totals.library_ms : data.totals.songs;
  return rows.map((row) => portalStatsGroupRow(dimension, row, `${portalStatsShare(row.value, whole)} of the library${weighted ? ' length' : ''}`));
}
const portalStatsNotes = {
  played: 'Plays come from each song’s latest play-count snapshot. A song counts toward every artist, album, group and country it belongs to.',
  playedByLength: 'Plays × song length, from each song’s latest play-count snapshot. A song counts toward every artist, album, group and country it belongs to.',
  counts: 'A song counts toward every artist, album, group and country it belongs to; countries follow From, else Based in.',
  countsByLength: 'Total length of the songs. A song counts toward every artist, album, group and country it belongs to; countries follow From, else Based in.'
};
function portalStatsRankBody(kind) {
  const value = portalStatsChoice(kind);
  const weighted = portalStatsWeighted(kind);
  return kind === 'played'
    ? portalStatsRanking(portalStatsPlayedRows(portalStatsData, value, weighted), 'play', weighted)
    : portalStatsRanking(portalStatsCountedRows(portalStatsData, value, weighted), 'song', weighted);
}

// Meter list: a name, a bar and a figure per row.
function portalStatsMeters(rows, { figure = (row) => portalStatsNumber(row.value), max = null, unit = '', columns = false, valueChars = null } = {}) {
  if (!rows.length) return portalStatsEmpty('No data yet');
  const top = max ?? Math.max(...rows.map((row) => row.value), 1);
  // One value width per list (or a fixed one shared by several lists), so every row splits the
  // remaining space the same way and bars share a start.
  valueChars ??= Math.max(...rows.map((row) => String(figure(row)).length), 1);
  return `<ol class="stats-meters${columns ? ' is-columns' : ''}" style="--rows: ${Math.ceil(rows.length / 2)}; --value-chars: ${valueChars}">${rows.map((row) => {
    const width = row.value > 0 ? Math.max((row.value / top) * 100, 1.5) : 0;
    const name = `<span class="stats-meter-name"><span class="stats-meter-title" title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</span>${row.sub ? `<span class="stats-meter-sub" title="${escapeHtml(row.sub)}">${escapeHtml(row.sub)}</span>` : ''}</span>`;
    const inner = `${name}<span class="stats-meter-bar" aria-hidden="true"><span style="width: ${width.toFixed(2)}%"></span></span><span class="stats-meter-value">${escapeHtml(figure(row))}</span>`;
    const label = `${row.context ? `${row.context} ` : ''}${row.label}${row.sub ? `, ${row.sub}` : ''}: ${unit ? portalStatsPlural(row.value, unit) : figure(row)}`;
    return `<li>${row.open ? `<button type="button" class="stats-meter" data-stats-open="${escapeHtml(row.open)}" aria-label="${escapeHtml(label)}">${inner}</button>` : `<div class="stats-meter" role="group" aria-label="${escapeHtml(label)}">${inner}</div>`}</li>`;
  }).join('')}</ol>`;
}

// Release years in clusters: gaps over 10 years cut the axis. Adjacent small clusters (each under 5%
// of dated songs) share one segment that lists only years with songs; other clusters fill empty years.
const PORTAL_STATS_GAP = 10;
const PORTAL_STATS_SPARSE = 0.05;
function portalStatsClusters(years) {
  const dated = years.reduce((sum, row) => sum + row.total, 0);
  const clusters = [];
  for (const row of years) {
    const last = clusters.at(-1);
    if (last && row.year - last.rows.at(-1).year <= PORTAL_STATS_GAP) last.rows.push(row);
    else clusters.push({ rows: [row] });
  }
  const segments = [];
  for (const cluster of clusters) {
    const total = cluster.rows.reduce((sum, row) => sum + row.total, 0);
    const sparse = clusters.length > 1 && total / dated < PORTAL_STATS_SPARSE;
    const last = segments.at(-1);
    if (sparse && last?.sparse) { last.rows.push(...cluster.rows); last.total += total; continue; }
    segments.push({ sparse, total, rows: [...cluster.rows] });
  }
  for (const segment of segments) {
    segment.first = segment.rows[0].year;
    segment.last = segment.rows.at(-1).year;
    if (segment.sparse) { segment.columns = segment.rows; continue; }
    const counts = new Map(segment.rows.map((row) => [row.year, row.total]));
    segment.columns = Array.from({ length: segment.last - segment.first + 1 }, (_, i) => ({ year: segment.first + i, total: counts.get(segment.first + i) || 0 }));
  }
  return segments;
}
function portalStatsYears(years, undated) {
  if (!years.length) return portalStatsEmpty('No release dates yet');
  const segments = portalStatsClusters(years);
  const peak = years.reduce((best, row) => (row.total > best.total ? row : best), years[0]);
  const { max, step } = portalStatsNiceMax(peak.total);
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const column = (row, labelEvery) => {
    const tip = `${row.year}: ${portalStatsPlural(row.total, 'song')}`;
    const label = labelEvery && row.year % labelEvery === 0 ? row.year : '';
    const height = row.total ? `max(2px, ${((row.total / max) * 100).toFixed(2)}%)` : '0';
    // Years with songs open their details; empty years only show the tip.
    const open = row.total ? ` role="button" data-stats-open="year:${row.year}" aria-label="${tip}, open details"` : ` role="img" aria-label="${tip}"`;
    return `<div class="stats-column${row.year === peak.year ? ' is-peak' : ''}" tabindex="0"${open} data-stats-tip="${tip}"><span class="stats-column-bar" style="height: ${height}"></span>${label ? `<span class="stats-column-label${row.year % (labelEvery * 2) ? ' is-minor' : ''}">${label}</span>` : ''}</div>`;
  };
  const body = segments.map((segment) => {
    const n = segment.columns.length;
    // Sparse and narrow segments show only their range; wide ones add year ticks.
    const labelEvery = segment.sparse || n < 6 ? 0 : n > 40 ? 10 : n > 16 ? 5 : 2;
    const range = segment.first === segment.last ? `${segment.first}` : `${segment.first}–${segment.last}`;
    return `<div class="stats-segment${segment.sparse ? ' is-sparse' : ''}" style="--count: ${n}"><div class="stats-segment-columns">${segment.columns.map((row) => column(row, labelEvery)).join('')}</div><span class="stats-segment-range${labelEvery ? '' : ' is-alone'}" title="${range}: ${portalStatsPlural(segment.total, 'song')}"><b>${range}</b><span>${portalStatsPlural(segment.total, 'song')}</span></span></div>`;
  }).join('<span class="stats-break" aria-hidden="true"></span>');
  const table = `<details class="stats-table"><summary>Table view</summary><table><thead><tr><th>Year</th><th>Songs</th></tr></thead><tbody>${years.map((row) => `<tr><td>${row.year}</td><td>${portalStatsNumber(row.total)}</td></tr>`).join('')}${undated ? `<tr><td>Unknown</td><td>${portalStatsNumber(undated)}</td></tr>` : ''}</tbody></table></details>`;
  return `<div class="stats-years"><div class="stats-y-axis" aria-hidden="true">${ticks.map((tick) => `<span style="bottom: ${(tick / max) * 100}%">${portalStatsNumber(tick)}</span>`).join('')}</div><div class="stats-plot">${ticks.map((tick) => `<span class="stats-grid-line" style="bottom: ${(tick / max) * 100}%"></span>`).join('')}<div class="stats-columns">${body}</div></div></div>${table}`;
}
function portalStatsYearsNote(years, undated) {
  if (!years.length) return undated ? `${portalStatsPlural(undated, 'song')} without a release date.` : '';
  const segments = portalStatsClusters(years);
  const peak = years.reduce((best, row) => (row.total > best.total ? row : best), years[0]);
  const parts = [`Peak ${peak.year} (${portalStatsPlural(peak.total, 'song')}).`];
  if (segments.length > 1) parts.push(`Gaps longer than ${PORTAL_STATS_GAP} years are cut from the axis${segments.some((s) => s.sparse) ? '; small clusters show only years with songs' : ''}.`);
  if (undated) parts.push(`${portalStatsPlural(undated, 'song')} without a release date.`);
  return parts.join(' ');
}

// Release year details: summary tiles, the year's top artists, its albums and a paged song list.
const PORTAL_YEAR_ALBUMS = 8;
function portalYearSummary(detail) {
  const tiles = [
    ['Songs', portalStatsNumber(detail.songs), detail.dated ? `${portalStatsShare(detail.songs, detail.dated)} of dated songs` : ''],
    ['Albums', portalStatsNumber(detail.albums), 'released this year'],
    ['Length', portalStatsDuration(detail.length_ms), ''],
    ['Plays', portalStatsNumber(detail.plays), 'latest snapshot']
  ];
  return `<dl class="year-tiles">${tiles.map(([label, value, sub]) => `<div class="year-tile"><dt>${label}</dt><dd>${escapeHtml(value)}</dd>${sub ? `<dd class="year-tile-sub">${escapeHtml(sub)}</dd>` : ''}</div>`).join('')}</dl>`;
}
function portalYearArtists(artists) {
  if (!artists?.length) return '<p class="detail-empty-text">No credited artists</p>';
  return `<ol class="year-artists">${artists.map((row) => {
    const name = row.title || `Artist ${row.artist_id}`;
    const artwork = row.artwork ? getArtworkUrl(row.artwork) : '';
    return `<li><button type="button" class="year-artist" data-year-artist="${escapeHtml(row.artist_id)}" data-artist-title="${escapeHtml(name)}"${artwork ? ` data-artist-artwork="${escapeHtml(artwork)}"` : ''} aria-label="${escapeHtml(`${name}, ${portalStatsPlural(row.songs, 'song')}`)}"><span class="year-artist-name">${escapeHtml(name)}</span><span class="year-artist-count">${escapeHtml(portalStatsPlural(row.songs, 'song'))}</span></button></li>`;
  }).join('')}</ol>`;
}
function portalYearAlbumCard(album) {
  const type = enumLabels.album_type?.[album.album_type] || '';
  const meta = [type, album.release_date, album.tracks ? portalStatsPlural(album.tracks, 'track') : ''].filter(Boolean).join(' · ');
  return `<div class="detail-mini-card"><button class="album-link" type="button" data-year-album="${escapeHtml(album.album_id)}">${escapeHtml(album.title || `Album ${album.album_id}`)}</button>${album.artists ? `<div class="detail-mini-meta">${escapeHtml(album.artists)}</div>` : ''}<div class="detail-mini-meta">${escapeHtml(meta || '-')}</div></div>`;
}
function portalYearAlbums(albums, all = false) {
  if (!albums?.length) return '<p class="detail-empty-text">No albums released this year</p>';
  const shown = all ? albums : albums.slice(0, PORTAL_YEAR_ALBUMS);
  const more = albums.length > shown.length ? `<button type="button" class="secondary-btn year-more" data-year-all-albums>Show all ${portalStatsNumber(albums.length)} albums</button>` : '';
  return `${shown.map(portalYearAlbumCard).join('')}${more}`;
}
function portalYearSongCard(song) {
  const plays = song.plays === null || song.plays === undefined ? 'no play data' : portalStatsPlural(Number(song.plays), 'play');
  const meta = [song.release_date, song.duration ? formatDuration(Number(song.duration)) : '', plays].filter(Boolean).join(' · ');
  return `<div class="detail-mini-card detail-song-card"><div class="detail-song-info"><button class="song-link" type="button" data-year-song="${escapeHtml(song.song_id)}">${escapeHtml(song.title || `Song ${song.song_id}`)}</button>${song.artists ? `<div class="detail-mini-meta">${escapeHtml(song.artists)}</div>` : ''}<div class="detail-mini-meta">${escapeHtml(meta)}</div></div>${renderLinkedSongAudio(song.audio)}</div>`;
}
function portalYearStep(year, label, direction) {
  if (year === null || year === undefined) return `<button type="button" class="year-step" disabled aria-label="No ${direction} year">${direction === 'previous' ? '‹' : '›'}</button>`;
  return `<button type="button" class="year-step" data-year-step="${year}" aria-label="${label} ${year}" title="${year}">${direction === 'previous' ? `‹ ${year}` : `${year} ›`}</button>`;
}
// Year links open records; bars on the Stats chart follow the shown year.
function portalYearSelect(year) {
  $('results').querySelectorAll('[data-stats-open]').forEach((item) => item.classList.toggle('is-selected', item.dataset.statsOpen === `year:${year}`));
}
async function portalYearDetail(year, request) {
  const detail = await fetchJson(`/api/v1/stats/years/${encodeURIComponent(year)}`);
  if (request !== portalDetailRequest) return;
  const content = $('detail-content');
  content.innerHTML = `<div class="detail-panel-header"><span>Release year ${escapeHtml(detail.year)}</span><div class="detail-panel-actions year-steps">${portalYearStep(detail.previous, 'Previous year,', 'previous')}${portalYearStep(detail.next, 'Next year,', 'next')}</div></div>
    ${portalYearSummary(detail)}
    ${renderDetailSection('Top artists')}${portalYearArtists(detail.artists)}
    ${renderDetailSection(`Albums (${portalStatsNumber(detail.albums)})`)}<div data-year-albums>${portalYearAlbums(detail.albums_list ?? [])}</div>
    ${renderDetailSection(`Songs (${portalStatsNumber(detail.songs)})`)}<div class="year-songs" data-year-songs></div><p class="meta" data-year-status role="status">Loading…</p><button type="button" class="secondary-btn year-more" data-year-more hidden>Load more</button>`;
  content.querySelectorAll('[data-year-step]').forEach((button) => button.onclick = () => {
    const next = Number(button.dataset.yearStep);
    portalYearSelect(next);
    showTableDetail('year', next).catch(portalError);
  });
  const bindAlbums = () => content.querySelectorAll('[data-year-album]').forEach((button) => button.onclick = () => portalOpenRecord('albums', Number(button.dataset.yearAlbum)).catch(portalError));
  const albums = content.querySelector('[data-year-albums]');
  const showAll = () => {
    albums.innerHTML = portalYearAlbums(detail.albums_list, true);
    bindAlbums();
  };
  albums.querySelector('[data-year-all-albums]')?.addEventListener('click', showAll);
  bindAlbums();
  content.querySelectorAll('[data-year-artist]').forEach((button) => {
    button.onclick = () => { hideArtistArtworkPreview(); portalOpenRecord('artists', Number(button.dataset.yearArtist)).catch(portalError); };
    bindArtistArtworkPreview(button);
  });
  await portalYearSongs(year, request, content);
}
async function portalYearSongs(year, request, content) {
  const list = content.querySelector('[data-year-songs]');
  const status = content.querySelector('[data-year-status]');
  const more = content.querySelector('[data-year-more]');
  let cursor = 0, count = 0, loading = false;
  const current = () => list.isConnected && request === portalDetailRequest;
  const load = async () => {
    if (loading || !current()) return;
    loading = true; more.disabled = true; status.hidden = false; status.textContent = 'Loading…';
    try {
      const data = await fetchJson(`/api/v1/stats/years/${encodeURIComponent(year)}/songs?after=${cursor}`);
      if (!current()) return;
      list.insertAdjacentHTML('beforeend', data.rows.map(portalYearSongCard).join(''));
      count += data.rows.length;
      // Bind only the cards added by this page, so earlier cards keep a single handler.
      list.querySelectorAll('[data-year-song]:not([data-bound])').forEach((button) => {
        button.dataset.bound = '';
        button.onclick = () => portalOpenRecord('songs', Number(button.dataset.yearSong)).catch(portalError);
      });
      list.querySelectorAll('[data-detail-audio-toggle]:not([data-bound])').forEach((button) => {
        button.dataset.bound = '';
        button.onclick = () => toggleDetailAudio(button);
      });
      if (!count) list.innerHTML = '<p class="detail-empty-text">No songs released this year</p>';
      cursor = data.nextCursor;
      status.textContent = ''; status.hidden = true;
      more.textContent = `Load more (${portalStatsNumber(count)} of ${portalStatsNumber(data.total)})`;
      more.hidden = cursor === null;
    } catch (error) {
      if (!current()) return;
      status.textContent = error.message;
      more.textContent = 'Retry'; more.hidden = false;
    } finally { loading = false; more.disabled = false; }
  };
  more.onclick = load;
  await load();
}

// Artist locations: a world map (default) or a meter chart. Map shapes are a static asset built by
// scripts/build-world-map.js and load once, the first time the map is shown.
let portalStatsMapData = null;
let portalStatsMapRequest = null;
const portalStatsLocationView = () => (portalStatsSaved().locations === 'chart' ? 'chart' : 'map');
function portalStatsViewSwitch(view) {
  return `<div class="stats-segmented" role="group" aria-label="Artist locations view">${[['map', 'Map'], ['chart', 'Chart']].map(([key, label]) => `<button type="button" data-stats-view="${key}" aria-pressed="${key === view}">${label}</button>`).join('')}</div>`;
}
// Up to five bins on a log scale (artist counts are skewed); small maxima get one bin per value.
function portalStatsBins(max) {
  if (max <= 0) return [];
  const edges = [];
  for (let i = 1; i <= 5; i++) {
    const edge = max <= 5 ? Math.min(i, max) : Math.max(Math.round(max ** (i / 5)), 1);
    if (!edges.length || edge > edges.at(-1)) edges.push(edge);
  }
  edges[edges.length - 1] = max;
  // Fewer bins than five still spread from the lightest to the darkest step.
  return edges.map((to, i) => ({ from: i ? edges[i - 1] + 1 : 1, to, level: edges.length === 1 ? 5 : Math.round(1 + (i * 4) / (edges.length - 1)) }));
}
const portalStatsCountryName = (row) => row.title || row.code;
function portalStatsMap(map, rows) {
  if (!rows.length) return portalStatsEmpty('No artist locations yet');
  const byCode = new Map(rows.map((row) => [row.code, row]));
  const bins = portalStatsBins(Math.max(...rows.map((row) => row.total)));
  const level = (value) => bins.find((bin) => value <= bin.to).level;
  const attrs = (row) => {
    const tip = `${portalStatsCountryName(row)}: ${portalStatsPlural(row.total, 'artist')}`;
    return `data-level="${level(row.total)}" tabindex="0" role="button" aria-label="${escapeHtml(tip)}" data-stats-tip="${escapeHtml(tip)}" data-stats-open="country:${escapeHtml(row.code)}"`;
  };
  const empty = [], filled = [], markers = [];
  for (const shape of map.land) empty.push(`<path class="stats-land" d="${shape}"/>`);
  for (const [code, shape] of Object.entries(map.countries)) {
    const row = byCode.get(code);
    if (!row) { empty.push(`<path class="stats-land" d="${shape.d}"/>`); continue; }
    // Tiny places are drawn but clicked through a marker on top.
    if (shape.marker) {
      filled.push(`<path class="stats-country-shape" data-level="${level(row.total)}" d="${shape.d}"/>`);
      markers.push(`<circle class="stats-country stats-marker" cx="${shape.marker[0]}" cy="${shape.marker[1]}" r="3.5" ${attrs(row)}/>`);
    } else filled.push(`<path class="stats-country" d="${shape.d}" ${attrs(row)}/>`);
  }
  const missing = rows.filter((row) => !map.countries[row.code]);
  const legend = `<div class="stats-map-legend" aria-hidden="true"><span>Artists</span>${bins.map((bin) => `<span class="stats-map-key"><span class="stats-map-swatch" data-level="${bin.level}"></span>${bin.from === bin.to ? bin.from : `${bin.from}–${bin.to}`}</span>`).join('')}<span class="stats-map-key"><span class="stats-map-swatch"></span>None</span></div>`;
  return `<figure class="stats-map"><svg viewBox="0 0 ${map.width} ${map.height}" role="group" aria-label="World map of artists per country">${empty.join('')}${filled.join('')}${markers.join('')}</svg></figure>${legend}${missing.length ? `<p class="stats-map-missing">Not on the map: ${missing.map((row) => `${escapeHtml(portalStatsCountryName(row))} (${portalStatsNumber(row.total)})`).join(', ')}</p>` : ''}`;
}
function portalStatsLocationTable(rows) {
  if (!rows.length) return '';
  return `<details class="stats-table"><summary>Table view</summary><table><thead><tr><th>Code</th><th>Country</th><th>Artists</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${escapeHtml(row.code)}</td><td>${escapeHtml(row.title || '')}</td><td>${portalStatsNumber(row.total)}</td></tr>`).join('')}</tbody></table></details>`;
}
function portalStatsLocationBody(view = portalStatsLocationView()) {
  const rows = portalStatsData.countries;
  let body;
  if (view === 'chart' || !rows.length) body = portalStatsMeters(rows.slice(0, 10).map((row) => ({ open: `country:${row.code}`, label: row.title ? `${row.code} · ${row.title}` : row.code, value: row.total })), { unit: 'artist', columns: true });
  else if (portalStatsMapData) body = portalStatsMap(portalStatsMapData, rows);
  else body = '<div class="stats-map is-pending" data-stats-map-pending><p class="stats-empty">Loading map…</p></div>';
  return body + portalStatsLocationTable(rows);
}
function portalStatsLocationNote(view = portalStatsLocationView()) {
  const n = portalStatsData.countries.length;
  const rule = 'Artists per country, by From, else Based in.';
  return view === 'chart' && n > 10 ? `${rule} Top 10 of ${portalStatsNumber(n)} countries; the map and table show all.` : rule;
}
function portalStatsLoadMap() {
  portalStatsMapRequest ||= fetch('data/world-map.json').then((response) => {
    if (!response.ok) throw new Error(`World map unavailable (${response.status})`);
    return response.json();
  }).then((map) => { portalStatsMapData = map; return map; }).catch((error) => { portalStatsMapRequest = null; throw error; });
  return portalStatsMapRequest;
}

// Library care, grouped by entity. Each entity: [key in the stats payload, list view, title, singular, plural, checks];
// each check: [key, what the failing rows lack]. Keys match src/care.js. Only checks with rows left get an item,
// and each item opens its list filtered to exactly those rows; finished checks collapse into one line.
const portalStatsCare = [
  ['songs', 'songs', 'Songs', 'song', 'songs', [
    ['authority', 'without an authority'], ['artist', 'without an artist'], ['album', 'not in an album'],
    ['release_date', 'without a release date'], ['genre', 'without a genre'], ['language', 'without a language'],
    ['vocal', 'with an unknown vocal'], ['audio', 'without a preview'], ['artwork', 'without artwork'], ['plays', 'without a play count']
  ]],
  ['albums', 'albums', 'Albums', 'album', 'albums', [
    ['authority', 'without an authority'], ['artist', 'without an artist (not a compilation)'], ['tracks', 'without tracks'],
    ['release_date', 'without a release date'], ['artwork', 'without artwork']
  ]],
  ['artists', 'artists', 'Artists', 'artist', 'artists', [
    ['authority', 'without an authority'], ['location', 'without a location'], ['artwork', 'without artwork'],
    ['referenced', 'not referenced by any song, album or artist']
  ]],
  ['countries', 'countries', 'Countries', 'country', 'countries', [['artist', 'not used by any artist']]],
  ['entries', 'entries', 'Entries', 'entry', 'entries', [['mapped', 'not mapped to a song'], ['matched', 'neither matched nor grouped']]],
  ['entry_groups', 'entry-groups', 'Entry groups', 'entry group', 'entry groups', [['reviewed', 'waiting for review'], ['confirmed_song', 'confirmed without a song']]],
  ['entry_mappings', 'mappings', 'Entry mappings', 'entry mapping', 'entry mappings', [['reviewed', 'waiting for review']]],
  ['issues', 'issues', 'Issues', 'issue', 'issues', [['resolved', 'unresolved']]]
];
// Short check names for the "Complete" line: the Missing filter's labels, plus the two lists that have no Missing filter.
const portalStatsCareNames = { mappings: { reviewed: 'Review' }, issues: { resolved: 'Resolution' } };
const portalStatsCareName = (resource, key) => (PortalModel.missing[resource] || portalStatsCareNames[resource] || {})[key] || key;
const portalStatsCheck = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';
const portalStatsChevron = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

// Where a check's item leads: its list, filtered to the rows that still fail it.
function portalStatsFixTarget(entity, key) {
  const spec = portalStatsCare.find(([name]) => name === entity);
  if (!spec || !spec[5].some(([check]) => check === key)) return null;
  const resource = spec[1];
  if (resource === 'mappings') return { resource, prefs: { filters: [{ field: 'status', operator: 'eq', value: '0' }] } };
  if (resource === 'issues') return { resource, prefs: { filters: [], includeResolved: false } };
  const prefs = { filters: [{ field: 'missing', operator: 'eq', value: key }] };
  if (resource === 'entry-groups') prefs.includeConfirmed = key === 'confirmed_song'; // confirmed groups are hidden by default
  return { resource, prefs };
}
async function portalStatsFix(entity, key) {
  const target = portalStatsFixTarget(entity, key);
  if (!target) return;
  // Replace the list's filters and search, keep its sort and page size, and start at page 1.
  await portalNavigate(target.resource, { ...portalView(target.resource), page: 1, search: '', ...target.prefs });
}

// Returns { html, open } so the card head can say how many checks still need attention.
function portalStatsCareParts(care = {}) {
  let open = 0;
  let chars = 1; // widest count, so every item's text and bar start at the same x across groups and columns
  const groups = portalStatsCare.map(([entity, resource, title, one, many, checks]) => {
    const counts = care[entity] || {};
    const total = Number(counts.total || 0);
    const head = `<h3 id="stats-care-${entity}"><span>${title}</span><span class="stats-care-total">${portalStatsNumber(total)}</span></h3>`;
    if (!total) return `<section class="stats-care-group" aria-labelledby="stats-care-${entity}">${head}<p class="stats-care-done is-empty">No ${many} yet</p></section>`;
    const todo = [];
    const complete = [];
    for (const [key, gap] of checks) {
      const done = Number(counts[key] || 0);
      const base = Object.hasOwn(counts, `${key}_of`) ? Number(counts[`${key}_of`] || 0) : total;
      const left = Math.max(base - done, 0);
      if (!left) { complete.push(portalStatsCareName(resource, key)); continue; }
      // Floor, so a check with rows left never reads 100%.
      const share = base > 0 ? Math.floor((done / base) * 100) : 0;
      const noun = left === 1 ? one : many;
      chars = Math.max(chars, portalStatsNumber(left).length);
      todo.push(`<li class="stats-care-item"><span class="stats-care-count">${portalStatsNumber(left)}</span><span class="stats-care-text"><span class="stats-care-gap">${noun} ${gap}</span><span class="stats-care-bar" aria-hidden="true"><span style="width: ${share}%"></span></span><span class="stats-care-meta">${share}% complete · ${portalStatsNumber(done)} of ${portalStatsNumber(base)}</span></span><button type="button" class="stats-care-go" data-stats-fix="${entity}:${key}" aria-label="Review ${portalStatsNumber(left)} ${noun} ${gap} (${share}% complete)">Review${portalStatsChevron}</button></li>`);
    }
    open += todo.length;
    const doneLine = complete.length ? `<p class="stats-care-done">${portalStatsCheck}<span>${todo.length ? `Complete: ${complete.join(', ')}` : `All ${complete.length === 1 ? 'checks' : `${complete.length} checks`} complete`}</span></p>` : '';
    return `<section class="stats-care-group" aria-labelledby="stats-care-${entity}">${head}${todo.length ? `<ul class="stats-care-todo">${todo.join('')}</ul>` : ''}${doneLine}</section>`;
  });
  return { html: `<div class="stats-care" style="--care-chars: ${chars}">${groups.join('')}</div>`, open };
}
function portalStatsCareBody(care = {}) { return portalStatsCareParts(care).html; }

function portalStatsHtml(data) {
  portalStatsData = data;
  const t = data.totals;
  const tiles = [['Plays', portalStatsNumber(t.plays)], ['Library length', portalStatsDuration(t.library_ms)]];
  const hero = `<section class="stats-hero" aria-labelledby="stats-hero"><div><h2 id="stats-hero">Estimated listening time</h2><p class="stats-hero-value">${t.listening_ms ? escapeHtml(portalStatsDuration(t.listening_ms)) : '—'}</p><p class="stats-hero-note">${t.snapshot ? `Latest update: ${escapeHtml(t.snapshot)}` : 'No play counts have been imported yet.'}</p></div><dl class="stats-tiles">${tiles.map(([label, value]) => `<div class="stats-tile"><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl></section>`;
  const rank = (kind, options) => {
    const weighted = portalStatsWeighted(kind);
    const title = portalStatsTitle(kind, weighted);
    return portalStatsCard(kind, title, `<div data-stats-body="${kind}">${portalStatsRankBody(kind)}</div>`, { note: portalStatsNotes[weighted ? `${kind}ByLength` : kind], wide: true, picker: portalStatsPicker(kind, title, options, portalStatsChoice(kind)), tools: portalStatsSwitch(kind, weighted) });
  };
  const view = portalStatsLocationView();
  const care = portalStatsCareParts(data.care);
  return `<div class="stats">${hero}<div class="stats-grid">
    ${rank('played', portalStatsPlayed)}
    ${rank('counts', portalStatsCounted)}
    ${portalStatsCard('years', 'Release year', portalStatsYears(data.years, data.undated), { note: portalStatsYearsNote(data.years, data.undated), wide: true })}
    ${portalStatsCard('locations', 'Artist locations', `<div data-stats-body="locations">${portalStatsLocationBody(view)}</div>`, { note: portalStatsLocationNote(view), wide: true, tools: data.countries.length ? portalStatsViewSwitch(view) : '' })}
    <section class="stats-section stats-card-wide" aria-labelledby="stats-care"><div class="stats-section-head"><h2 id="stats-care">Library care</h2><span class="stats-care-summary">${care.open ? `${portalStatsPlural(care.open, 'check')} to review` : 'All checks complete'}</span></div>${care.html}<p class="stats-note" data-stats-note="care">Each item opens its list filtered to the records that still need attention. Entity totals are row counts.</p></section>
  </div></div>`;
}

function portalStatsTooltipElement() {
  let tip = document.getElementById('stats-tooltip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'stats-tooltip'; tip.className = 'stats-tooltip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.append(tip); }
  return tip;
}
function portalStatsTips(root) {
  const tip = portalStatsTooltipElement();
  const show = (target) => {
    tip.textContent = target.dataset.statsTip;
    tip.hidden = false;
    const box = target.getBoundingClientRect();
    const width = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(box.left + box.width / 2 - width / 2, 8), window.innerWidth - width - 8)}px`;
    tip.style.top = `${Math.max(box.top - tip.offsetHeight - 6, 8)}px`;
  };
  const hide = () => { tip.hidden = true; };
  root.querySelectorAll('[data-stats-tip]').forEach((target) => {
    target.onpointerenter = target.onfocus = () => show(target);
    target.onpointerleave = target.onblur = hide;
  });
}

// Genre, language, vocal and media rows open Gallery's songs view at that group.
async function portalStatsOpenGroup(groupBy, key) {
  const saved = portalPreferences.views.gallery;
  const prefs = portalGalleryPrefs({ ...(saved && typeof saved === 'object' ? saved : {}), mode: 'songs', groupBy, search: '' });
  await portalNavigate('gallery', prefs);
  if (state.currentView?.type !== 'gallery') return;
  const index = portalGalleryGroups.findIndex((group) => String(group.key) === key);
  $('results').querySelector(`[data-group-index="${index}"]`)?.scrollIntoView({ block: 'start' });
}
function portalBindStatsRows(root) {
  root.querySelectorAll('img').forEach((img) => {
    img.onerror = () => img.remove();
    if (img.complete && !img.naturalWidth) img.remove();
  });
  const open = (target) => {
    const [kind, rest] = target.dataset.statsOpen.split(/:(.*)/s);
    if (kind === 'group') {
      const [groupBy, key] = rest.split(/:(.*)/s);
      portalStatsOpenGroup(groupBy, key).catch(portalError);
      return;
    }
    $('results').querySelectorAll('[data-stats-open]').forEach((item) => item.classList.toggle('is-selected', item.dataset.statsOpen === target.dataset.statsOpen));
    showTableDetail(kind, kind === 'country' ? rest : Number(rest)).catch(portalError);
  };
  root.querySelectorAll('[data-stats-fix]').forEach((button) => {
    const [entity, key] = button.dataset.statsFix.split(':');
    button.onclick = () => portalStatsFix(entity, key).catch(portalError);
  });
  root.querySelectorAll('[data-stats-open]').forEach((target) => {
    target.onclick = () => open(target);
    // Map shapes are not buttons; Enter and Space open them like one.
    if (!(target instanceof HTMLButtonElement)) target.onkeydown = (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(target); } };
  });
  portalStatsTips(root);
}
function portalStatsShowLocations(root) {
  const body = root.querySelector('[data-stats-body="locations"]');
  if (!body) return;
  const view = portalStatsLocationView();
  body.innerHTML = portalStatsLocationBody(view);
  const note = root.querySelector('[data-stats-note="locations"]');
  if (note) note.textContent = portalStatsLocationNote(view);
  root.querySelectorAll('[data-stats-view]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.statsView === view)));
  portalBindStatsRows(body);
  if (!body.querySelector('[data-stats-map-pending]')) return;
  const data = portalStatsData;
  portalStatsLoadMap().then(() => {
    // Ignore a map that arrives after a reload, a navigation or a switch to the chart.
    if (portalStatsData === data && body.isConnected && portalStatsLocationView() === 'map') portalStatsShowLocations(root);
  }).catch((error) => {
    const pending = body.querySelector('[data-stats-map-pending]');
    if (pending) pending.innerHTML = `<p class="stats-empty">${escapeHtml(error.message)}. Use Chart instead.</p>`;
  });
}
function portalBindStats(root) {
  portalBindStatsRows(root);
  const refresh = (kind) => {
    const weighted = portalStatsWeighted(kind);
    const title = portalStatsTitle(kind, weighted);
    root.querySelector(`#stats-${kind}`).textContent = title;
    root.querySelector(`[data-stats-pick="${kind}"]`).setAttribute('aria-label', title);
    root.querySelector(`[data-stats-note="${kind}"]`).textContent = portalStatsNotes[weighted ? `${kind}ByLength` : kind];
    const body = root.querySelector(`[data-stats-body="${kind}"]`);
    body.innerHTML = portalStatsRankBody(kind);
    portalBindStatsRows(body);
  };
  const remember = (change) => { portalPreferences.views.stats = { ...portalStatsSaved(), ...change }; portalSave(); };
  root.querySelectorAll('[data-stats-pick]').forEach((select) => {
    select.onchange = () => { remember({ [select.dataset.statsPick]: select.value }); refresh(select.dataset.statsPick); };
  });
  root.querySelectorAll('[data-stats-weight]').forEach((input) => {
    input.onchange = () => { remember({ [`${input.dataset.statsWeight}ByLength`]: input.checked }); refresh(input.dataset.statsWeight); };
  });
  root.querySelectorAll('[data-stats-view]').forEach((button) => {
    button.onclick = () => {
      if (button.dataset.statsView === portalStatsLocationView()) return;
      remember({ locations: button.dataset.statsView });
      portalStatsShowLocations(root);
    };
  });
  portalStatsShowLocations(root);
  if (!root.dataset.statsTipScroll) {
    root.dataset.statsTipScroll = '1';
    root.addEventListener('scroll', () => { portalStatsTooltipElement().hidden = true; }, { passive: true });
  }
}

async function portalLoadStats(request) {
  const results = $('results');
  const previous = results.querySelector('.stats');
  // Refetch keeps the previous render, dimmed, instead of flashing a loading message.
  if (previous) previous.classList.add('is-loading');
  else results.innerHTML = '<p class="meta">Loading…</p>';
  let data;
  try {
    data = await fetchJson('/api/v1/stats');
  } catch (error) {
    if (request !== portalRequest) return;
    if (previous) previous.classList.remove('is-loading');
    else results.innerHTML = '<div class="empty-state">Unable to load results. Use Reload to try again.</div>';
    throw error;
  }
  if (request !== portalRequest) return;
  portalPreferences.view = 'stats';
  state.currentView = { type: 'stats', key: 'stats', label: 'Stats' };
  const scroll = previous ? results.scrollTop : 0;
  results.innerHTML = portalStatsHtml(data);
  results.scrollTop = scroll;
  portalBindStats(results);
  renderSidebar(); portalSave();
}
