// Tools: read-only library analyses run on demand from the Tools view.
//
// Entries by artist: which artists in the library each import entry is (or looks like it is) by.
// - An entry with a CONFIRMED mapping is linked: its artists are the mapped song's song_artists.
// - Any other entry is matched from its own metadata, with the same rules the Entry song-creation
//   preview uses (server.js collectReferencedAuthorityCodes / findUniqueArtistNames):
//     authority  the song's Apple Music artist IDs → artist_authorities (authority 1 = Apple Music)
//     name       the credited names → an artist title or alias, case-insensitive; a name that fits
//                more than one artist is ambiguous and ignored.
const APPLE_MUSIC = 1;
// Song authorities shown as link buttons: Apple Music, Spotify, SoundCloud, YouTube (Music), Rate Your Music.
const LINK_AUTHORITIES = [1, 3, 4, 5, 7];
const MATCHES = ['authority', 'name'];

const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
const list = (value) => (Array.isArray(value) ? value : value === null || value === undefined || value === '' ? [] : [value]).map(text).filter(Boolean);
// The key names are compared on: Unicode-compatible, trimmed, single spaces, lower case.
const nameKey = (value) => text(value).normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();

// What an entry's metadata says about its artists: Apple Music artist IDs and credited names.
// Apple Music exports (source type 1) carry artists[] and songs[0].artistID; only the song's own
// artists count, so an album or performer listed in artists[] but not on the song is left out.
// Legacy iTunes exports (source type 2) pair artist[] codes with artist_label[] names; without
// labels, artist_primary holds the name. raw_artist joins several artists with ", " in both.
function entryArtistClues(entry) {
  const ids = new Set();
  const names = new Set();
  const addName = (value) => { const name = text(value); if (name) names.add(name); };
  if (Number(entry.source_type) === 2) {
    for (const id of list(entry.itunes_ids)) if (id !== '0') ids.add(id);
    const labels = list(entry.itunes_labels);
    labels.forEach(addName);
    if (!labels.length) [entry.primary_2512, entry.primary_2504].forEach(addName);
  } else {
    const songIds = list(entry.song_artist_ids);
    songIds.forEach((id) => ids.add(id));
    for (const artist of Array.isArray(entry.artists) ? entry.artists : []) {
      if (songIds.length && !songIds.includes(text(artist?.id))) continue;
      if (!songIds.length && text(artist?.id)) ids.add(text(artist.id)); // no song credits: every listed artist is a clue
      const titles = artist?.title && typeof artist.title === 'object' ? Object.values(artist.title) : [artist?.title];
      titles.forEach(addName);
    }
  }
  const raw = text(entry.raw_artist);
  if (raw) { addName(raw); raw.split(/\s*,\s*/).forEach(addName); }
  return { ids: [...ids], names: [...names] };
}

// An unmapped Apple Music entry (source type 1) can still be previewed from its own export: songs[0].audio.
// Only http(s) URLs count; iTunes exports have no preview link.
function entryAudio(entry) {
  if (Number(entry.source_type) !== 1) return null;
  const url = text(entry.song_audio);
  return /^https?:\/\//i.test(url) ? url : null;
}

// Name key → artist ID, keeping only names that belong to exactly one artist.
function uniqueNameIndex(rows) {
  const found = new Map();
  for (const { name, artist_id: id } of rows) {
    const key = nameKey(name);
    if (!key) continue;
    if (!found.has(key)) found.set(key, new Set());
    found.get(key).add(Number(id));
  }
  return new Map([...found].filter(([, ids]) => ids.size === 1).map(([key, ids]) => [key, [...ids][0]]));
}

// Group entries under each artist they are linked to or look like they are by.
// entries: rows with entry fields and metadata clues; linked: Map entry_id → [{ artist_id, song_id }] for every mapped entry;
// authorities: Map Apple Music code → artist_id; names: Map name key → artist_id; artists: Map id → { title, artwork };
// songs: Map song_id → { artists: [titles], albums: [titles], authorities: [{ authority, code }], audio } for mapped songs.
// A mapped entry shows its song's artists and albums instead of the imported text, plus the song's authority links and
// preview track (audio: a URL, or null when the song has none). An unmapped entry's audio is its Apple Music export's
// own preview link (entryAudio), or null.
function groupEntriesByArtist({ entries, linked, authorities, names, artists, songs = new Map(), entryGroups = new Map(), match = MATCHES }) {
  const groups = new Map();
  const add = (artistId, entry, via, songId = null) => {
    if (!groups.has(artistId)) groups.set(artistId, new Map());
    const rows = groups.get(artistId);
    const song = songId ? songs.get(songId) : null;
    const joined = (values) => (values?.length ? values.join(', ') : null);
    const row = rows.get(entry.entry_id) || { id: entry.entry_id, title: entry.raw_title,
      artist: song ? joined(song.artists) : entry.raw_artist, album: song ? joined(song.albums) : entry.raw_album,
      source_type: Number(entry.source_type), group_ids: entryGroups.get(entry.entry_id) || [], mapped: Boolean(songId), song_id: songId, authorities: song?.authorities || [], audio: (songId ? song?.audio : entryAudio(entry)) || null, via: [] };
    if (!row.via.includes(via)) row.via.push(via);
    rows.set(entry.entry_id, row);
  };
  let matchedUnmapped = 0;
  for (const entry of entries) {
    // Mapped (CONFIRMED) entries take their artists from the song only, even when that song has none.
    if (linked.has(entry.entry_id)) { for (const link of linked.get(entry.entry_id)) add(link.artist_id, entry, 'song', link.song_id); continue; }
    const clues = entryArtistClues(entry);
    let matched = false;
    if (match.includes('authority')) for (const id of clues.ids) if (authorities.has(id)) { add(authorities.get(id), entry, 'authority'); matched = true; }
    if (match.includes('name')) for (const name of clues.names) { const id = names.get(nameKey(name)); if (id !== undefined) { add(id, entry, 'name'); matched = true; } }
    if (matched) matchedUnmapped++;
  }
  const result = [...groups].map(([id, rows]) => {
    const list = [...rows.values()].sort((a, b) => a.id - b.id);
    return { id, title: artists.get(id)?.title || `Artist ${id}`, artwork: artists.get(id)?.artwork || null, total: list.length, unmapped: list.filter((row) => !row.mapped).length, entries: list };
  }).sort((a, b) => b.total - a.total || b.unmapped - a.unmapped || a.title.localeCompare(b.title) || a.id - b.id);
  return { artists: result, matchedUnmapped };
}

function parseMatch(value) {
  if (value === undefined) return MATCHES;
  if (typeof value !== 'string') throw Object.assign(new Error('match must be a comma-separated list.'), { status: 400 });
  const chosen = value.split(',').map((item) => item.trim()).filter(Boolean);
  const unknown = chosen.filter((item) => !MATCHES.includes(item));
  if (unknown.length) throw Object.assign(new Error(`Unknown match: ${unknown.join(', ')}. Use ${MATCHES.join(', ')}.`), { status: 400 });
  return MATCHES.filter((item) => chosen.includes(item));
}

function registerTools({ app, database, handleError, title }) {
  app.get('/api/v1/tools/entry-artists', async (req, res) => {
    try {
      const match = parseMatch(req.query.match);
      const payload = await database.transaction(async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        await client.query("SET LOCAL statement_timeout = '30s'");
        const all = async (sql, params) => (await client.query(sql, params)).rows;
        // Only the metadata the matching reads, not the whole raw_json (artwork URLs, play counts…).
        const entries = await all(`SELECT e.entry_id, e.raw_title, e.raw_artist, e.raw_album, s.source_type,
            e.raw_json #> '{songs,0,artistID}' AS song_artist_ids, e.raw_json #>> '{songs,0,audio}' AS song_audio,
            (SELECT json_agg(json_build_object('id', a -> 'id', 'title', a -> 'title'))
              FROM json_array_elements(CASE WHEN json_typeof(e.raw_json -> 'artists') = 'array' THEN e.raw_json -> 'artists' END) a) AS artists,
            e.raw_json -> 'artist' AS itunes_ids, e.raw_json -> 'artist_label' AS itunes_labels,
            e.raw_json ->> 'artist_primary 2512' AS primary_2512, e.raw_json ->> 'artist_primary 2504' AS primary_2504
          FROM entries e JOIN sources s USING (source_id) ORDER BY e.entry_id`);
        const linked = new Map();
        for (const row of await all(`SELECT DISTINCT m.entry_id, m.song_id, sa.artist_id FROM entry_mapping m JOIN song_artists sa USING (song_id) WHERE m.status = 1`)) {
          if (!linked.has(row.entry_id)) linked.set(row.entry_id, []);
          linked.get(row.entry_id).push({ artist_id: row.artist_id, song_id: row.song_id });
        }
        // A mapped entry whose song has no artists still counts as mapped, so it is never matched by metadata.
        for (const row of await all('SELECT DISTINCT entry_id FROM entry_mapping WHERE status = 1')) if (!linked.has(row.entry_id)) linked.set(row.entry_id, []);
        const authorities = new Map();
        for (const row of await all('SELECT authority_code, array_agg(DISTINCT artist_id) AS ids FROM artist_authorities WHERE authority = $1 GROUP BY authority_code', [APPLE_MUSIC])) {
          if (row.ids.length === 1) authorities.set(text(row.authority_code), row.ids[0]); // a code on two artists is ambiguous
        }
        const names = uniqueNameIndex(await all(`SELECT artist_id, title AS name FROM artist_titles UNION SELECT artist_id, normalized_title FROM artist_titles
          UNION SELECT artist_id, alias FROM artist_alias UNION SELECT artist_id, normalized_alias FROM artist_alias`));
        const artists = new Map((await all(`SELECT a.artist_id, ${title('artist', 'a.artist_id')} AS title, a.artwork FROM artists a`)).map((row) => [row.artist_id, row]));
        // Mapped songs: artists in credit order and album titles (as the Songs list shows them), their link authorities and preview track.
        const songs = new Map((await all(`SELECT s.song_id,
            ARRAY(SELECT ${title('artist', 'sa.artist_id')} FROM song_artists sa WHERE sa.song_id = s.song_id ORDER BY sa.display_order) AS artists,
            ARRAY(SELECT DISTINCT ${title('album', 'at.album_id')} AS t FROM album_tracks at WHERE at.song_id = s.song_id ORDER BY t) AS albums,
            COALESCE((SELECT json_agg(json_build_object('authority', authority, 'code', authority_code) ORDER BY array_position($1::int[], authority::int), authority_code)
              FROM song_authorities WHERE song_id = s.song_id AND authority = ANY($1::int[])), '[]') AS authorities,
            NULLIF(btrim(s.audio), '') AS audio
          FROM songs s WHERE s.song_id IN (SELECT song_id FROM entry_mapping WHERE status = 1)`, [LINK_AUTHORITIES])).map((row) => [row.song_id, row]));
        // Mapping groups each entry belongs to (usually one), lowest ID first.
        const entryGroups = new Map((await all('SELECT entry_id, array_agg(group_id ORDER BY group_id) AS ids FROM entry_group_entries GROUP BY entry_id'))
          .map((row) => [row.entry_id, row.ids.map(Number)]));
        const mappedEntries = linked.size;
        const { artists: groups, matchedUnmapped } = groupEntriesByArtist({ entries, linked, authorities, names, artists, songs, entryGroups, match });
        return {
          match,
          summary: { entries: entries.length, mapped: mappedEntries, unmapped: entries.length - mappedEntries, matchedUnmapped, artists: groups.length },
          artists: groups
        };
      });
      res.json(payload);
    } catch (error) { handleError(res, error); }
  });
}

module.exports = { LINK_AUTHORITIES, registerTools, entryArtistClues, entryAudio, uniqueNameIndex, groupEntriesByArtist, parseMatch, nameKey, MATCHES };
