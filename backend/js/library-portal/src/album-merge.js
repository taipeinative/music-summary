const { createHash } = require('node:crypto');

const children = {
  album_titles: 'locale', album_artists: 'display_order',
  album_authorities: 'authority, authority_code', album_tracks: 'disc_number, track_number',
  album_track_counts: 'disc_number'
};
function fail(message, status = 409) {
  const error = new Error(message); error.status = status; throw error;
}

async function albumMergePlan(client, sourceId, targetId) {
  if (![sourceId, targetId].every((id) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647)) fail('Source and target album IDs must be positive integers.', 400);
  if (sourceId === targetId) fail('Cannot merge an album into itself.', 400);
  const albums = (await client.query('SELECT * FROM albums WHERE album_id = ANY($1::int[]) ORDER BY album_id', [[sourceId, targetId]])).rows;
  const source = albums.find((row) => row.album_id === sourceId);
  const target = albums.find((row) => row.album_id === targetId);
  if (!source || !target) fail(`${!source ? 'Source' : 'Target'} album was not found.`, 404);
  const snapshot = { albums };
  for (const [table, order] of Object.entries(children)) {
    snapshot[table] = (await client.query(`SELECT * FROM ${table} WHERE album_id = ANY($1::int[]) ORDER BY album_id, ${order}`, [[sourceId, targetId]])).rows;
  }
  const rows = (table, id) => snapshot[table].filter((row) => row.album_id === id);
  const name = (id) => { const titles = rows('album_titles', id); return (titles.find((row) => row.fallback) || titles[0])?.title || `Album ${id}`; };
  const warnings = [], conflicts = [];
  const targetTitles = rows('album_titles', targetId);
  let hasFallback = targetTitles.some((row) => row.fallback);
  const titles = rows('album_titles', sourceId).map((row) => {
    const existing = targetTitles.find((item) => item.locale === row.locale);
    if (existing && existing.title !== row.title) warnings.push(`Locale ${row.locale}: keep target title "${existing.title}"; source title "${row.title}" is retained in History only.`);
    const fallback = !existing && !hasFallback && row.fallback;
    if (fallback) hasFallback = true;
    return { ...row, fallback, action: existing ? 'keep-target' : 'add' };
  });
  if (!hasFallback && !targetTitles.length && titles.length) titles[0].fallback = true;
  const seenArtists = new Set(rows('album_artists', targetId).map((row) => row.artist_id));
  let order = Math.max(0, ...rows('album_artists', targetId).map((row) => row.display_order));
  const artists = rows('album_artists', sourceId).map((row) => {
    const duplicate = seenArtists.has(row.artist_id); seenArtists.add(row.artist_id);
    return { ...row, display_order: duplicate ? row.display_order : ++order, action: duplicate ? 'skip-duplicate' : 'add' };
  });
  if (order > 32767) conflicts.push('Merged artist display order exceeds the database limit.');
  const targetTracks = rows('album_tracks', targetId);
  const tracks = rows('album_tracks', sourceId).map((row) => {
    const existing = targetTracks.find((item) => item.disc_number === row.disc_number && item.track_number === row.track_number);
    if (existing && existing.song_id !== row.song_id) conflicts.push(`Disc ${row.disc_number}, track ${row.track_number}: source song ${row.song_id} conflicts with target song ${existing.song_id}.`);
    return { ...row, action: existing ? (existing.song_id === row.song_id ? 'skip-duplicate' : 'conflict') : 'move' };
  });
  const counts = new Map();
  for (const row of snapshot.album_track_counts) counts.set(row.disc_number, Math.max(counts.get(row.disc_number) || 0, row.track_count));
  for (const row of snapshot.album_tracks) counts.set(row.disc_number, Math.max(counts.get(row.disc_number) || 0, row.track_number));
  const trackCounts = [...counts].sort((a, b) => a[0] - b[0]).map(([disc_number, track_count]) => ({ disc_number, track_count }));
  const fields = { album_type: target.album_type ?? source.album_type, artwork: target.artwork?.trim() ? target.artwork : source.artwork,
    release_date: target.release_date || source.release_date,
    disc_count: Math.max(target.disc_count || 0, source.disc_count || 0, ...counts.keys()) || null };
  for (const key of ['album_type', 'artwork', 'release_date']) {
    if (source[key] != null && target[key] != null && String(source[key]) !== String(target[key])) warnings.push(`${key}: keep the target value.`);
  }
  const artistIds = [...new Set(snapshot.album_artists.map((row) => row.artist_id))];
  const songIds = [...new Set(tracks.map((row) => row.song_id))];
  const artistNames = (await client.query(`SELECT a.artist_id, (SELECT title FROM artist_titles WHERE artist_id = a.artist_id ORDER BY fallback DESC, locale LIMIT 1) AS title FROM artists a WHERE artist_id = ANY($1::int[])`, [artistIds])).rows;
  const songNames = (await client.query(`SELECT s.song_id, (SELECT title FROM song_titles WHERE song_id = s.song_id ORDER BY fallback DESC, locale LIMIT 1) AS title FROM songs s WHERE song_id = ANY($1::int[])`, [songIds])).rows;
  const displayTitles = targetTitles.map((row) => ({ ...row, action: titles.some((item) => item.locale === row.locale && item.title !== row.title) ? 'conflict' : 'keep' }));
  for (const row of titles) displayTitles.push({ ...row, action: row.action === 'add' ? 'add' : targetTitles.some((item) => item.locale === row.locale && item.title === row.title) ? 'skip-duplicate' : 'conflict' });
  const display = {
    titles: displayTitles.sort((a, b) => a.locale - b.locale),
    artists: [...rows('album_artists', targetId).map((row) => ({ ...row, action: 'keep' })), ...artists]
      .map((row) => ({ ...row, title: artistNames.find((item) => item.artist_id === row.artist_id)?.title || `Artist ${row.artist_id}` })),
    authorities: [...rows('album_authorities', targetId).map((row) => ({ ...row, action: 'keep' })), ...rows('album_authorities', sourceId).map((row) => ({ ...row, action: 'add' }))],
    trackCounts: trackCounts.map((row) => ({ ...row, action: rows('album_track_counts', targetId).some((item) => item.disc_number === row.disc_number && item.track_count === row.track_count) ? 'keep' : 'add' })),
    tracks: tracks.map((row) => ({ ...row, title: songNames.find((item) => item.song_id === row.song_id)?.title || `Song ${row.song_id}` }))
  };
  return { dryRun: true, display, sourceAlbum: { id: sourceId, title: name(sourceId) }, targetAlbum: { id: targetId, title: name(targetId) },
    previewToken: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
    titles, artists, tracks, trackCounts, authorities: rows('album_authorities', sourceId), fields, warnings, conflicts,
    canMerge: !conflicts.length };
}

async function mergeAlbums(client, sourceId, targetId, previewToken) {
  const plan = await albumMergePlan(client, sourceId, targetId);
  if (!previewToken || plan.previewToken !== previewToken) fail('Album data changed or preview is missing. Run Preview Merge again.');
  if (!plan.canMerge) fail(plan.conflicts.join(' '));
  const f = plan.fields;
  await client.query('UPDATE albums SET artwork = $2, release_date = $3, disc_count = $4, album_type = $5, updated_at = now() WHERE album_id = $1', [targetId, f.artwork, f.release_date, f.disc_count, f.album_type]);
  for (const row of plan.titles.filter((row) => row.action === 'add')) await client.query(`INSERT INTO album_titles(album_id, locale, title, normalized_title, fallback) VALUES($1,$2,$3,$4,$5)`, [targetId, row.locale, row.title, row.normalized_title, row.fallback]);
  for (const row of plan.artists.filter((row) => row.action === 'add')) await client.query('INSERT INTO album_artists(album_id, artist_id, display_order) VALUES($1,$2,$3)', [targetId, row.artist_id, row.display_order]);
  for (const row of plan.tracks.filter((row) => row.action === 'move')) await client.query('INSERT INTO album_tracks(album_id, song_id, disc_number, track_number) VALUES($1,$2,$3,$4)', [targetId, row.song_id, row.disc_number, row.track_number]);
  for (const row of plan.trackCounts) await client.query(`INSERT INTO album_track_counts(album_id, disc_number, track_count) VALUES($1,$2,$3)
    ON CONFLICT(album_id, disc_number) DO UPDATE SET track_count = EXCLUDED.track_count`, [targetId, row.disc_number, row.track_count]);
  await client.query('UPDATE album_authorities SET album_id = $2 WHERE album_id = $1', [sourceId, targetId]);
  for (const table of Object.keys(children)) await client.query(`DELETE FROM ${table} WHERE album_id = $1`, [sourceId]);
  await client.query('DELETE FROM albums WHERE album_id = $1', [sourceId]);
  return { sourceAlbumId: sourceId, targetAlbumId: targetId };
}

module.exports = { albumMergePlan, mergeAlbums };
