let portalGalleryGroups = [];
// The section queue owns at most one Audio; a token discards late queue responses and events.
let portalGalleryPlayer = null;
let portalGalleryPlayerToken = 0;

function portalGalleryPlayButton(label) {
  const name = `Play previews in ${label}`;
  return `<button type="button" class="gallery-play" data-gallery-play title="${escapeHtml(name)}" aria-label="${escapeHtml(name)}" style="--progress: 0"><svg class="gallery-play-ring" viewBox="0 0 36 36" aria-hidden="true"><circle class="gallery-play-track" cx="18" cy="18" r="16.5" pathLength="100"/><circle class="gallery-play-progress" cx="18" cy="18" r="16.5" pathLength="100"/></svg><span class="gallery-play-icon">${audioPlayIcon}</span></button>`;
}
function portalGallerySetButton(button, status, label, detail = '') {
  if (!button) return;
  const playing = status === 'playing';
  const name = playing ? `Pause previews in ${label}` : status === 'loading' ? `Loading previews in ${label}` : `${status === 'paused' ? 'Resume' : 'Play'} previews in ${label}`;
  const text = detail ? `${name} (${detail})` : name;
  button.classList.toggle('playing', playing);
  button.classList.toggle('is-active', status !== 'idle');
  button.setAttribute('aria-busy', String(status === 'loading'));
  button.setAttribute('title', text);
  button.setAttribute('aria-label', text);
  button.querySelector('.gallery-play-icon').innerHTML = playing ? audioPauseIcon : audioPlayIcon;
  if (status === 'idle') button.style.setProperty('--progress', '0');
}
function portalGalleryTrackDetail(player) {
  const track = player.tracks[player.index];
  return track ? `${player.index + 1} of ${player.tracks.length}: ${track.title || `Song ${track.songId}`}` : '';
}
function portalGalleryProgress(player) {
  const duration = Number(player.audio?.duration);
  const progress = Number.isFinite(duration) && duration > 0 ? (player.audio.currentTime / duration) * 100 : 0;
  player.button.style.setProperty('--progress', String(Math.max(0, Math.min(progress, 100))));
}
function stopGalleryAudio() {
  portalGalleryPlayerToken++;
  const player = portalGalleryPlayer;
  portalGalleryPlayer = null;
  if (!player) return;
  player.audio?.pause();
  portalGallerySetButton(player.button, 'idle', player.label);
}
function portalGalleryPlayAt(player, index) {
  if (portalGalleryPlayer !== player) return;
  player.audio?.pause();
  // The queue ends after its last track; it never restarts from the beginning.
  if (index >= player.tracks.length) { stopGalleryAudio(); return; }
  const audio = new Audio(player.tracks[index].audio);
  player.audio = audio;
  player.index = index;
  const current = () => portalGalleryPlayer === player && player.audio === audio;
  const next = () => { if (current()) portalGalleryPlayAt(player, index + 1); };
  player.button.style.setProperty('--progress', '0');
  portalGallerySetButton(player.button, 'playing', player.label, portalGalleryTrackDetail(player));
  audio.addEventListener('timeupdate', () => { if (current()) portalGalleryProgress(player); });
  audio.addEventListener('ended', next, { once: true });
  // A broken preview is skipped; a blocked autoplay stops the queue instead of racing through it.
  audio.addEventListener('error', next, { once: true });
  audio.play().catch((error) => { if (!current()) return; if (error?.name === 'NotAllowedError') stopGalleryAudio(); else next(); });
}
async function portalToggleGalleryPlayback(button, prefs, group, request) {
  const player = portalGalleryPlayer;
  if (player && player.button === button) {
    if (!player.audio) { stopGalleryAudio(); return; }
    if (player.audio.paused) {
      const audio = player.audio;
      portalGallerySetButton(button, 'playing', player.label, portalGalleryTrackDetail(player));
      audio.play().catch(() => { if (portalGalleryPlayer === player && player.audio === audio) stopGalleryAudio(); });
    } else {
      player.audio.pause();
      portalGallerySetButton(button, 'paused', player.label, portalGalleryTrackDetail(player));
    }
    return;
  }
  stopGalleryAudio();
  stopDetailAudio();
  stopPreviewAudio();
  const token = ++portalGalleryPlayerToken;
  const next = { button, label: group.label, tracks: [], index: -1, audio: null };
  portalGalleryPlayer = next;
  portalGallerySetButton(button, 'loading', group.label);
  let data;
  try { data = await fetchJson(portalGalleryUrl(prefs, { group: group.key }).replace('/api/v1/gallery?', '/api/v1/gallery/queue?')); }
  catch (error) {
    if (token !== portalGalleryPlayerToken) return;
    stopGalleryAudio();
    if (request === portalRequest) portalError(error);
    return;
  }
  if (token !== portalGalleryPlayerToken || portalGalleryPlayer !== next) return;
  if (!data.tracks.length) {
    stopGalleryAudio();
    button.disabled = true;
    button.setAttribute('title', `No preview tracks in ${group.label}`);
    button.setAttribute('aria-label', `No preview tracks in ${group.label}`);
    return;
  }
  next.tracks = data.tracks;
  portalGalleryPlayAt(next, 0);
}

function portalGalleryPrefs(prefs) {
  const mode = typeof prefs.mode === 'string' && Object.hasOwn(PortalGallery.modes, prefs.mode) ? prefs.mode : 'albums';
  const groupBy = PortalGallery.modes[mode].includes(prefs.groupBy) ? prefs.groupBy : PortalGallery.modes[mode][0];
  const sorts = prefs.sorts && typeof prefs.sorts === 'object' && !Array.isArray(prefs.sorts) ? prefs.sorts : {};
  const sort = Array.isArray(sorts[mode]) ? sorts[mode] : [];
  const filtersByMode = prefs.filtersByMode && typeof prefs.filtersByMode === 'object' && !Array.isArray(prefs.filtersByMode) ? prefs.filtersByMode : {};
  const filters = Array.isArray(filtersByMode[mode]) ? filtersByMode[mode] : [];
  return { ...prefs, mode, groupBy, sorts, sort, filtersByMode, filters };
}
function portalGalleryUrl(prefs, extra = {}) {
  return '/api/v1/gallery?' + new URLSearchParams({ mode: prefs.mode, groupBy: prefs.groupBy, search: prefs.search || '', sort: JSON.stringify(prefs.sort || []), filters: JSON.stringify(prefs.filters || []), ...extra });
}
function portalGallerySort(prefs) {
  return portalFilter({
    resource: prefs.mode, prefs, extraSortFields: PortalGallery.sortFields[prefs.mode] || [],
    onApply: (candidate) => portalNavigate('gallery', {
      ...prefs,
      sorts: { ...prefs.sorts, [prefs.mode]: candidate.sort },
      filtersByMode: { ...prefs.filtersByMode, [prefs.mode]: candidate.filters }
    })
  });
}
function portalGalleryCard(row, mode) {
  const artwork = getArtworkUrl(row.artwork);
  const subtitle = mode === 'artists' ? `${row.album_count} ${row.album_count === 1 ? 'album' : 'albums'}` : row.artists || '—';
  const footer = mode === 'artists' ? `${row.track_count} ${row.track_count === 1 ? 'track' : 'tracks'}` : row.year || '—';
  const fallback = `<svg viewBox="0 0 24 24" aria-hidden="true">${navIcons[mode]}</svg>`;
  return `<button type="button" class="gallery-card" data-record="${row.id}" aria-pressed="false"><span class="gallery-artwork">${fallback}${artwork ? `<img src="${escapeHtml(artwork)}" alt="" loading="lazy">` : ''}</span><span class="gallery-card-title" title="${escapeHtml(row.title || '')}">${escapeHtml(row.title || 'Untitled')}</span><span class="gallery-card-subtitle" title="${escapeHtml(subtitle)}">${escapeHtml(subtitle)}</span><span class="gallery-card-year">${escapeHtml(footer)}</span></button>`;
}
function portalBindGalleryCards(container, mode) {
  const selected = $('results').querySelector('[data-record][aria-pressed="true"]')?.dataset.record;
  container.querySelectorAll('img').forEach((img) => {
    img.onerror = () => img.remove();
    if (img.complete && !img.naturalWidth) img.remove();
  });
  container.querySelectorAll('[data-record]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.record === selected));
    button.onclick = () => {
      $('results').querySelectorAll('[data-record]').forEach((card) => card.setAttribute('aria-pressed', String(card.dataset.record === button.dataset.record)));
      showTableDetail(resourceTables[mode], Number(button.dataset.record)).catch(portalError);
    };
  });
}
function portalGalleryMoreLabel(button, group) {
  button.hidden = group.rows.length >= group.total;
  button.textContent = `Load more (${group.rows.length} of ${group.total})`;
}
async function portalLoadGallery(prefs, request) {
  prefs = portalGalleryPrefs(prefs);
  $('gallery-sort').onclick = () => portalGallerySort(prefs);
  $('gallery-sort').title = 'Filter and sort';
  $('gallery-sort').setAttribute('aria-label', $('gallery-sort').title);
  const select = $('gallery-grouping');
  select.innerHTML = PortalGallery.modes[prefs.mode].map((key) => `<option value="${key}" ${key === prefs.groupBy ? 'selected' : ''}>${PortalGallery.countryGroups[key] || key[0].toUpperCase() + key.slice(1)}</option>`).join('');
  select.onchange = () => portalNavigate('gallery', { ...prefs, search: $('portal-search').value, groupBy: select.value }).catch(portalError);
  $('gallery-mode-switch').querySelectorAll('button').forEach((button) => {
    button.classList.toggle('active', button.dataset.mode === prefs.mode);
    button.setAttribute('aria-pressed', String(button.dataset.mode === prefs.mode));
    button.onclick = () => portalNavigate('gallery', { ...prefs, search: $('portal-search').value, mode: button.dataset.mode, groupBy: PortalGallery.modes[button.dataset.mode][0] }).catch(portalError);
  });
  $('results').innerHTML = '<p class="meta">Loading…</p>';
  let payload;
  try { payload = await fetchJson(portalGalleryUrl(prefs)); }
  catch (error) {
    if (request === portalRequest) $('results').innerHTML = '<div class="empty-state">Unable to load results. Use Reload to try again.</div>';
    if (request === portalRequest) throw error;
    return;
  }
  if (request !== portalRequest) return;
  portalPreferences.view = 'gallery';
  portalPreferences.views.gallery = prefs;
  $('gallery-sort').classList.toggle('is-active', Boolean(prefs.sort.length || prefs.filters.length));
  state.currentView = { type: 'gallery', key: prefs.mode, label: 'Gallery' };
  portalGalleryGroups = payload.groups;
  $('results').innerHTML = payload.groups.map((group, index) => `<section class="gallery-group" data-group-index="${index}"><div class="gallery-group-head" style="--depth: ${group.depth}"><h2>${escapeHtml(group.label)}<small>${group.total}</small></h2>${portalGalleryPlayButton(group.label)}</div><div class="gallery-members"><div class="gallery-grid">${group.rows.map((row) => portalGalleryCard(row, prefs.mode)).join('')}</div><button type="button" class="secondary-btn gallery-more" aria-label="Load more ${escapeHtml(group.label)}"></button></div></section>`).join('') || '<div class="empty-state">No results</div>';
  $('results').scrollTop = 0;
  portalBindGalleryCards($('results'), prefs.mode);
  $('results').querySelectorAll('[data-group-index]').forEach((section) => {
    const group = portalGalleryGroups[Number(section.dataset.groupIndex)];
    const more = section.querySelector('.gallery-more');
    const play = section.querySelector('[data-gallery-play]');
    play.onclick = () => portalToggleGalleryPlayback(play, prefs, group, request).catch(portalError);
    portalGalleryMoreLabel(more, group);
    more.onclick = async () => {
      more.disabled = true;
      try {
        const data = await fetchJson(portalGalleryUrl(prefs, { group: group.key, page: group.page + 1 }));
        if (request !== portalRequest) return;
        const next = data.groups[0];
        // A changed database can invalidate the next page; refresh all groups together.
        if (!next || next.page !== group.page + 1) { await portalNavigate('gallery'); return; }
        const ids = new Set(group.rows.map((row) => row.id));
        const added = next.rows.filter((row) => !ids.has(row.id));
        group.rows.push(...added); group.total = next.total; group.page = next.page;
        section.querySelector('h2 small').textContent = group.total;
        section.querySelector('.gallery-grid').insertAdjacentHTML('beforeend', added.map((row) => portalGalleryCard(row, prefs.mode)).join(''));
        portalBindGalleryCards(section, prefs.mode);
        portalGalleryMoreLabel(more, group);
        // Do not keep offering pages after the last page when records moved during browsing.
        if (next.page * next.pageSize >= next.total) more.hidden = true;
      } catch (error) { if (request === portalRequest) portalError(error); }
      finally { more.disabled = false; }
    };
  });
  renderSidebar(); portalSave();
}
