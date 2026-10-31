function mergeValue(value, action = 'keep') {
  const kind = action === 'add' || action === 'move' ? 'added' : action === 'skip-duplicate' ? 'duplicate' : action === 'conflict' ? 'conflict' : 'kept';
  return `<span class="merge-${kind}">${escapeHtml(value ?? '-')}</span>`;
}
function mergeSection(title, body) {
  return `<section class="merge-section"><h4>${escapeHtml(title)}</h4>${body || '<p class="detail-empty-text">None</p>'}</section>`;
}
function mergeTitles(rows = []) {
  return rows.length ? `<div class="detail-extra-list">${rows.map((row) => `<div class="detail-locale-row">
    <span class="detail-locale-code ${row.fallback ? 'detail-locale-fallback' : ''}">${escapeHtml(enumLabels.locale[row.locale] || row.locale)}</span>
    <span class="detail-locale-title ${row.fallback ? 'detail-locale-fallback' : ''}">${mergeValue(row.title, row.action)}</span>
    </div>`).join('')}</div>` : '';
}
function mergeAuthorities(rows = []) {
  return rows.length ? `<div class="authority-list">${[...rows].sort((a, b) => Number(a.authorityValue ?? a.authority) - Number(b.authorityValue ?? b.authority)).map((row) => {
    const code = row.code ?? row.authority_code;
    const label = enumLabels.source_type[row.authorityValue ?? row.authority] || row.authority;
    return `<div class="authority-row"><span class="authority-source">${escapeHtml(label)}</span><span class="authority-code" title="${escapeHtml(code)}">${mergeValue(code, row.action)}</span></div>`;
  }).join('')}</div>` : '';
}
function mergeItems(rows, value) {
  return rows?.length ? `<ul class="merge-items">${rows.map((row) => `<li>${value(row)}</li>`).join('')}</ul>` : '';
}
function renderArtistMergeDetails(preview) {
  if (!preview) return '';
  const data = preview.display || {};
  const relations = (direction, type = 1) => (data.relations || []).filter((row) => row.direction === direction && row.relation_to_ref === type)
    .map((row) => mergeValue(`${row.id} (${row.title})`, row.action)).join(', ') || 'None';
  const other = (data.relations || []).filter((row) => row.relation_to_ref !== 1);
  return `<section class="preview-section merge-preview" data-artist-merge-preview>
    <h3>Merge Preview</h3><p>Artist ${escapeHtml(preview.sourceArtist.id)} (${escapeHtml(preview.sourceArtist.title)}) → Artist ${escapeHtml(preview.targetArtist.id)} (${escapeHtml(preview.targetArtist.title)})</p>
    ${mergeSection('Titles', mergeTitles(data.titles))}
    ${mergeSection('Alias', (data.aliases || []).map((row) => `<div>${mergeValue(row.alias, row.action)}${row.source ? ` <span class="merge-note">from ${escapeHtml(row.source === 'title' ? `${row.locale || 'und'} title` : 'alias')}</span>` : ''}</div>`).join(''))}
    ${mergeSection('Authority', mergeAuthorities(data.authorities))}
    ${mergeSection('Relations', `<p>Is member of: ${relations('outgoing')}</p><p>Has member: ${relations('incoming')}</p>${other.length ? `<p>Related: ${other.map((row) => mergeValue(`${row.id} (${row.title})`, row.action)).join(', ')}</p>` : ''}`)}
    ${mergeSection('Changed Albums', mergeItems(preview.references?.albums, (row) => escapeHtml(`${row.albumId} (${row.title})`)))}
    ${mergeSection('Changed Songs', mergeItems(preview.references?.songs, (row) => escapeHtml(`${row.songId} (${row.title})`)))}
  </section>`;
}
function renderAlbumMergeDetails(preview) {
  if (!preview) return '';
  const data = preview.display || {};
  return `<section class="preview-section merge-preview" data-album-merge-preview>
    <h3>Merge Preview</h3><p>Album ${escapeHtml(preview.sourceAlbum.id)} (${escapeHtml(preview.sourceAlbum.title)}) → Album ${escapeHtml(preview.targetAlbum.id)} (${escapeHtml(preview.targetAlbum.title)})</p>
    ${preview.conflicts.length ? `<div class="preview-status preview-status-danger">${mergeItems(preview.conflicts, (row) => escapeHtml(row))}</div>` : ''}
    ${mergeSection('Titles', mergeTitles(data.titles))}
    ${mergeSection('Artists', mergeItems(data.artists, (row) => mergeValue(`${row.artist_id} (${row.title})`, row.action)))}
    ${mergeSection('Authority', mergeAuthorities(data.authorities))}
    ${mergeSection('Track Counts', mergeItems(data.trackCounts, (row) => mergeValue(`Disc ${row.disc_number}: ${row.track_count}`, row.action)))}
    ${mergeSection('Changed Songs', mergeItems(data.tracks, (row) => `${mergeValue(`${row.song_id} (${row.title})`, row.action === 'move' ? 'keep' : row.action)} <span class="merge-note">${escapeHtml(`${row.disc_number}.${row.track_number}`)}</span>`))}
  </section>`;
}
