const Gallery = require('../public/js/gallery-model');
const { membership } = require('./gallery');
const { CARE_CHECKS, careSql } = require('./care');

// The newest snapshot of each song is its current play count; equal dates keep the larger count.
const LATEST_PLAYS = `SELECT DISTINCT ON (song_id) song_id, play_count, snapshot_date FROM song_play_counts ORDER BY song_id, snapshot_date DESC, play_count DESC`;
const LOCATION_ROWS = `SELECT ac.artist_id, ac.country_code FROM artist_countries ac
  WHERE ac.relation = 1 OR (ac.relation = 0 AND NOT EXISTS (SELECT 1 FROM artist_countries n WHERE n.artist_id = ac.artist_id AND n.relation = 1))`;
// Stats dimension → Gallery grouping, so group numbers always agree with Gallery.
const GROUPS = { genres: 'genre', languages: 'locale', vocals: 'vocal', media: 'media' };
const TOP = 10;

// Library care counts come from the shared checks in care.js (also used by the Missing filter).
const CARE = Object.fromEntries(Object.keys(CARE_CHECKS).map((entity) => [entity, careSql(entity)]));

const songsAs = 'SELECT s.*, s.song_id AS id FROM songs s';
// Genre and media keep only their top level so each row is a peer of the others.
function catalogRows(groupBy, rows, extra = () => ({})) {
  const found = new Map(rows.map((row) => [row.key, row]));
  return Gallery.catalog[groupBy].filter((group) => !group.depth && found.has(group.key))
    .map((group) => ({ key: group.key, label: group.label, ...extra(found.get(group.key)) }));
}
const byValue = (a, b) => b.value - a.value || a.label.localeCompare(b.label);

function registerStats({ app, database, handleError, title, titleOrder }) {
  app.get('/api/v1/stats', async (_req, res) => {
    try {
      const songTitle = title('song', 's.song_id');
      const artistTitle = title('artist', 'a.artist_id');
      const albumTitle = title('album', 'al.album_id');
      const countryTitle = (code) => `(SELECT title FROM country_titles WHERE country_code = ${code} ORDER BY ${titleOrder()} LIMIT 1)`;
      const mainArtists = `(SELECT string_agg(${title('artist', 'sa.artist_id')}, ', ' ORDER BY sa.display_order) FROM song_artists sa WHERE sa.song_id = s.song_id AND sa.role = 0)`;
      const albumArtists = `(SELECT string_agg(${title('artist', 'aa.artist_id')}, ', ' ORDER BY aa.display_order) FROM album_artists aa WHERE aa.album_id = al.album_id)`;
      // Same artwork choice as Gallery: an album with artwork, preferring full albums.
      const songArtwork = `(SELECT x.artwork FROM album_tracks tr JOIN albums x USING (album_id) WHERE tr.song_id = s.song_id AND NULLIF(btrim(x.artwork), '') IS NOT NULL ORDER BY (x.album_type = 2) DESC, x.album_id LIMIT 1)`;
      const payload = await database.transaction(async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        await client.query("SET LOCAL statement_timeout = '15s'");
        const one = async (sql) => (await client.query(sql)).rows[0];
        const all = async (sql) => (await client.query(sql)).rows;
        const latest = `latest AS (${LATEST_PLAYS})`;

        const totals = await one(`WITH ${latest} SELECT (SELECT count(*) FROM songs)::int AS songs, (SELECT count(*) FROM artists)::int AS artists,
          (SELECT coalesce(sum(duration), 0) FROM songs)::bigint AS library_ms,
          (SELECT coalesce(sum(l.play_count), 0) FROM latest l)::bigint AS plays,
          (SELECT coalesce(sum(l.play_count::bigint * s.duration), 0) FROM latest l JOIN songs s USING (song_id))::bigint AS listening_ms,
          (SELECT max(snapshot_date) FROM latest)::text AS snapshot`);

        // Each ranking comes twice: by plays or song count, and weighted by song length (ms).
        // Played rankings count every credited song; a song without play data counts as 0 plays.
        const playWeight = (weighted, song) => (weighted ? `coalesce(l.play_count, 0)::bigint * ${song}.duration` : 'coalesce(l.play_count, 0)');
        const playedRows = async (weighted) => {
          const w = (song) => playWeight(weighted, song);
          const rows = {
            songs: await all(`WITH ${latest} SELECT s.song_id AS id, ${songTitle} AS title, ${mainArtists} AS sub, ${songArtwork} AS artwork, (${w('s')})::bigint AS value
              FROM latest l JOIN songs s USING (song_id) WHERE l.play_count > 0 ORDER BY value DESC, id LIMIT ${TOP}`),
            artists: await all(`WITH ${latest}, credits AS (SELECT DISTINCT song_id, artist_id FROM song_artists)
              SELECT a.artist_id AS id, ${artistTitle} AS title, a.artwork, sum(${w('d')})::bigint AS value, count(*)::int AS songs
              FROM credits c JOIN songs d USING (song_id) LEFT JOIN latest l USING (song_id) JOIN artists a USING (artist_id) GROUP BY a.artist_id HAVING sum(l.play_count) > 0 ORDER BY value DESC, id LIMIT ${TOP}`),
            albums: await all(`WITH ${latest}, tracks AS (SELECT DISTINCT album_id, song_id FROM album_tracks)
              SELECT al.album_id AS id, ${albumTitle} AS title, ${albumArtists} AS sub, al.artwork, sum(${w('d')})::bigint AS value, count(*)::int AS songs
              FROM tracks t JOIN songs d USING (song_id) LEFT JOIN latest l USING (song_id) JOIN albums al USING (album_id) GROUP BY al.album_id HAVING sum(l.play_count) > 0 ORDER BY value DESC, id LIMIT ${TOP}`),
            countries: await all(`WITH ${latest}, location AS (${LOCATION_ROWS}), song_country AS (SELECT DISTINCT loc.country_code, sa.song_id FROM location loc JOIN song_artists sa USING (artist_id))
              SELECT sc.country_code AS id, ${countryTitle('sc.country_code')} AS title, sum(${w('d')})::bigint AS value, count(*)::int AS songs
              FROM song_country sc JOIN songs d USING (song_id) LEFT JOIN latest l USING (song_id) GROUP BY sc.country_code HAVING sum(l.play_count) > 0 ORDER BY value DESC, id LIMIT ${TOP}`)
          };
          for (const [dimension, groupBy] of Object.entries(GROUPS)) {
            const found = await all(`WITH ${latest} SELECT g.key, sum(${w('p')})::bigint AS value, count(DISTINCT p.id)::int AS songs
              FROM (${songsAs}) p LEFT JOIN latest l ON l.song_id = p.id CROSS JOIN LATERAL (${membership('songs', groupBy)}) g GROUP BY g.key HAVING sum(l.play_count) > 0`);
            rows[dimension] = catalogRows(groupBy, found, (row) => ({ value: Number(row.value), songs: row.songs })).sort(byValue).slice(0, TOP);
          }
          for (const list of Object.values(rows)) for (const row of list) row.value = Number(row.value);
          return rows;
        };
        const countRows = async (weighted) => {
          const w = (song) => (weighted ? `sum(${song}.duration)` : 'count(*)');
          const rows = {
            artists: await all(`WITH credits AS (SELECT DISTINCT song_id, artist_id FROM song_artists)
              SELECT a.artist_id AS id, ${artistTitle} AS title, a.artwork, (${w('d')})::bigint AS value,
              (SELECT count(DISTINCT album_id) FROM album_artists WHERE artist_id = a.artist_id)::int AS albums
              FROM credits c JOIN songs d USING (song_id) JOIN artists a USING (artist_id) GROUP BY a.artist_id ORDER BY value DESC, id LIMIT ${TOP}`),
            albums: await all(`WITH tracks AS (SELECT DISTINCT album_id, song_id FROM album_tracks)
              SELECT al.album_id AS id, ${albumTitle} AS title, ${albumArtists} AS sub, al.artwork, (${w('d')})::bigint AS value
              FROM tracks t JOIN songs d USING (song_id) JOIN albums al USING (album_id) GROUP BY al.album_id ORDER BY value DESC, id LIMIT ${TOP}`),
            countries: await all(`WITH location AS (${LOCATION_ROWS}), song_country AS (SELECT DISTINCT loc.country_code, sa.song_id FROM location loc JOIN song_artists sa USING (artist_id))
              SELECT sc.country_code AS id, ${countryTitle('sc.country_code')} AS title, (${w('d')})::bigint AS value,
              (SELECT count(DISTINCT x.artist_id) FROM location x JOIN song_artists y USING (artist_id) WHERE x.country_code = sc.country_code)::int AS artists
              FROM song_country sc JOIN songs d USING (song_id) GROUP BY sc.country_code ORDER BY value DESC, id LIMIT ${TOP}`)
          };
          for (const [dimension, groupBy] of Object.entries(GROUPS)) {
            const found = await all(`SELECT g.key, (${w('p')})::bigint AS value FROM (${songsAs}) p CROSS JOIN LATERAL (${membership('songs', groupBy)}) g GROUP BY g.key`);
            rows[dimension] = catalogRows(groupBy, found, (row) => ({ value: Number(row.value) })).sort(byValue).slice(0, TOP);
          }
          for (const list of Object.values(rows)) for (const row of list) row.value = Number(row.value);
          return rows;
        };
        const played = { plays: await playedRows(false), time: await playedRows(true) };
        const counts = { songs: await countRows(false), time: await countRows(true) };

        const years = await all('SELECT extract(year FROM release_date)::int AS year, count(*)::int AS total FROM songs WHERE release_date IS NOT NULL GROUP BY 1 ORDER BY 1');
        const undated = (await one('SELECT count(*)::int AS n FROM songs WHERE release_date IS NULL')).n;
        const countries = await all(`WITH location AS (${LOCATION_ROWS}) SELECT l.country_code AS code, ${countryTitle('l.country_code')} AS title, count(DISTINCT l.artist_id)::int AS total
          FROM location l GROUP BY l.country_code ORDER BY total DESC, l.country_code`); // every country: the map shows them all
        const care = {};
        for (const [entity, sql] of Object.entries(CARE)) care[entity] = await one(sql);
        return {
          totals: { ...totals, library_ms: Number(totals.library_ms), plays: Number(totals.plays), listening_ms: Number(totals.listening_ms) },
          played, counts, years, undated, countries, care
        };
      }, { readOnly: true });
      res.json(payload);
    } catch (error) { handleError(res, error); }
  });

  // Release year details: the year's songs (by songs.release_date) and the albums released that year.
  const yearParam = (value) => {
    if (typeof value !== 'string' || !/^\d{1,4}$/.test(value)) fail('Invalid release year.');
    return Number(value);
  };
  const readOnly = (work) => database.transaction(async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    await client.query("SET LOCAL statement_timeout = '15s'");
    return work(client);
  }, { readOnly: true });
  app.get('/api/v1/stats/years/:year', async (req, res) => {
    try {
      const year = yearParam(req.params.year);
      const artistTitle = title('artist', 'a.artist_id');
      const albumTitle = title('album', 'al.album_id');
      const albumArtists = `(SELECT string_agg(${title('artist', 'aa.artist_id')}, ', ' ORDER BY aa.display_order) FROM album_artists aa WHERE aa.album_id = al.album_id)`;
      const payload = await readOnly(async (client) => {
        const one = async (sql) => (await client.query(sql, [year])).rows[0];
        const all = async (sql) => (await client.query(sql, [year])).rows;
        const inYear = (column) => `${column} IS NOT NULL AND extract(year FROM ${column})::int = $1`;
        const totals = await one(`WITH latest AS (${LATEST_PLAYS}), songs_in AS (SELECT song_id, duration FROM songs WHERE ${inYear('release_date')})
          SELECT (SELECT count(*) FROM songs_in)::int AS songs,
            (SELECT count(*) FROM songs WHERE release_date IS NOT NULL)::int AS dated,
            (SELECT coalesce(sum(duration), 0) FROM songs_in)::bigint AS length_ms,
            (SELECT coalesce(sum(l.play_count), 0) FROM songs_in s JOIN latest l USING (song_id))::bigint AS plays,
            (SELECT count(*) FROM albums WHERE ${inYear('release_date')})::int AS albums,
            (SELECT max(extract(year FROM release_date))::int FROM songs WHERE extract(year FROM release_date)::int < $1) AS previous,
            (SELECT min(extract(year FROM release_date))::int FROM songs WHERE extract(year FROM release_date)::int > $1) AS next`);
        if (!totals.songs && !totals.albums) fail('No songs or albums were released in that year.', 404);
        const artists = await all(`WITH credits AS (SELECT DISTINCT sa.artist_id, sa.song_id FROM song_artists sa JOIN songs s USING (song_id) WHERE ${inYear('s.release_date')})
          SELECT a.artist_id, ${artistTitle} AS title, a.artwork, count(*)::int AS songs
          FROM credits c JOIN artists a USING (artist_id) GROUP BY a.artist_id ORDER BY songs DESC, a.artist_id LIMIT ${TOP}`);
        const albumList = await all(`SELECT al.album_id, ${albumTitle} AS title, ${albumArtists} AS artists, al.album_type, al.release_date::text AS release_date, al.artwork,
            (SELECT count(DISTINCT song_id) FROM album_tracks t WHERE t.album_id = al.album_id)::int AS tracks
          FROM albums al WHERE ${inYear('al.release_date')} ORDER BY al.release_date, al.album_id`);
        return { year, ...totals, length_ms: Number(totals.length_ms), plays: Number(totals.plays), artists, albums_list: albumList };
      });
      res.json(payload);
    } catch (error) { handleError(res, error); }
  });
  app.get('/api/v1/stats/years/:year/songs', async (req, res) => {
    try {
      const year = yearParam(req.params.year);
      const after = req.query.after ?? '0';
      if (typeof after !== 'string' || !/^\d{1,6}$/.test(after)) fail('Invalid song cursor.');
      const offset = Number(after);
      const pageSize = 25;
      const songTitle = title('song', 's.song_id');
      const mainArtists = `(SELECT string_agg(${title('artist', 'sa.artist_id')}, ', ' ORDER BY sa.display_order) FROM song_artists sa WHERE sa.song_id = s.song_id AND sa.role = 0)`;
      const payload = await readOnly(async (client) => {
        const where = 's.release_date IS NOT NULL AND extract(year FROM s.release_date)::int = $1';
        const total = (await client.query(`SELECT count(*)::int AS n FROM songs s WHERE ${where}`, [year])).rows[0].n;
        // Release date order, then ID, so pages are stable; plays are the latest snapshot (none → null).
        const rows = (await client.query(`WITH latest AS (${LATEST_PLAYS})
          SELECT s.song_id, ${songTitle} AS title, ${mainArtists} AS artists, s.release_date::text AS release_date, s.duration, NULLIF(btrim(s.audio), '') AS audio, l.play_count AS plays
          FROM songs s LEFT JOIN latest l USING (song_id) WHERE ${where} ORDER BY s.release_date, s.song_id OFFSET $2 LIMIT $3`, [year, offset, pageSize])).rows;
        return { rows, total, pageSize, nextCursor: offset + rows.length < total ? offset + rows.length : null };
      });
      res.json(payload);
    } catch (error) { handleError(res, error); }
  });
}
function fail(message, status = 400) { const error = new Error(message); error.status = status; throw error; }

module.exports = { registerStats, LATEST_PLAYS, GROUPS, CARE };
