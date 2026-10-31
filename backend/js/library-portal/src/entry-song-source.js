function sourceValues(value) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [value];
  return values.map((item) => typeof item === 'string' || typeof item === 'number' ? String(item).trim() : '');
}

function authorityCodes(value) {
  return [...new Set(sourceValues(value).filter((code) => code && code !== '0'))];
}

// Adapt the legacy iTunes snapshot only for the song-creation plan. Never rewrite raw_json.
function entrySongSource(entry) {
  const raw = entry.raw_json || {};
  if (Number(entry.source_type) !== 2 || (Array.isArray(raw.songs) && raw.songs.length)) return entry;
  const title = [entry.raw_title, raw['name 2512'], raw['name 2504']].find((value) => typeof value === 'string' && value.trim());
  const labels = sourceValues(raw.artist_label);
  const ids = sourceValues(raw.artist);
  const artists = Array.from({ length: Math.max(ids.length, labels.length) }, (_, index) => ({
    id: ids[index] && ids[index] !== '0' ? ids[index] : null,
    title: labels[index] || ''
  })).filter((artist) => artist.id || artist.title);
  if (!artists.length) {
    const name = [raw['artist_primary 2512'], raw['artist_primary 2504'], entry.raw_artist].find((value) => typeof value === 'string' && value.trim());
    if (name) artists.push({ id: null, title: name.trim() });
  }
  return {
    ...entry,
    namedArtists: artists.filter((artist) => !artist.id).map((artist) => artist.title),
    raw_json: {
      ...raw,
      songs: [{
        title: title ? { und: title.trim() } : {},
        id: authorityCodes(raw.apple_music),
        isrc: authorityCodes(raw.isrc),
        artistID: authorityCodes(raw.artist),
        releaseDate: raw.release_date
      }],
      artists
    }
  };
}

module.exports = { entrySongSource, authorityCodes };
