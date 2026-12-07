const Gallery = require('../public/js/gallery-model');
const { compile, rules } = require('./query');

function membership(mode, groupBy) {
  if (Object.hasOwn(Gallery.countryGroups, groupBy)) return `SELECT DISTINCT unnest(CASE WHEN cardinality(p.${groupBy}) = 0 THEN ARRAY['unknown']::text[] ELSE p.${groupBy} END) AS key`;
  if (groupBy === 'genre' || groupBy === 'media') {
    const values = Gallery.catalog[groupBy].map((g) => `('${g.key}', ${g.mask}::bigint)`).join(',');
    return `SELECT key FROM (VALUES ${values}) tags(key, bits) WHERE (p.${groupBy === 'genre' ? 'genre_tag' : 'media_tag'}::bigint & bits) <> 0`;
  }
  if (groupBy === 'tag') return `SELECT bits::text AS key FROM unnest(ARRAY[0,1,2,4]) bits WHERE CASE WHEN bits = 0 THEN p.artist_tag = 0 ELSE (p.artist_tag & bits) <> 0 END`;
  if (groupBy === 'type' || groupBy === 'vocal') return `SELECT p.${groupBy === 'type' ? 'album_type' : 'vocal'}::text AS key`;
  if (groupBy === 'locale') {
    const type = mode === 'albums' ? 'album' : 'artist';
    const codes = mode === 'songs'
      ? 'SELECT locale FROM song_locales WHERE song_id = p.id'
      : `SELECT locale FROM ${type}_titles WHERE ${type}_id = p.id AND fallback`;
    const cases = Gallery.catalog.locale.map((g) => `WHEN code IN (${g.codes.join(',')}) THEN '${g.key}'`).join(' ');
    return `SELECT DISTINCT CASE ${cases} ELSE 'undefined' END AS key FROM unnest(COALESCE(NULLIF(ARRAY(${codes}), ARRAY[]::integer[]), ARRAY[1])) code`;
  }
  return `SELECT unnest(CASE WHEN p.release_date IS NULL THEN ARRAY['unknown'] ELSE ARRAY['decade:' || (floor(extract(year FROM p.release_date) / 10) * 10)::int, 'year:' || extract(year FROM p.release_date)::int] END) AS key`;
}

const artistCounts = (id) => `(SELECT count(DISTINCT album_id)::int FROM album_artists WHERE artist_id = ${id}) AS album_count, (SELECT count(DISTINCT song_id)::int FROM song_artists WHERE artist_id = ${id}) AS track_count`;

// Section members are expanded to playable songs in the order a listener expects for each mode.
const queueExpansion = {
  songs: { join: 'JOIN songs s ON s.song_id = r.id', order: '' },
  albums: { join: 'JOIN album_tracks t ON t.album_id = r.id JOIN songs s ON s.song_id = t.song_id', order: ', t.disc_number, t.track_number, s.song_id' },
  artists: { join: 'JOIN song_artists t ON t.artist_id = r.id JOIN songs s ON s.song_id = t.song_id', order: ', s.release_date NULLS LAST, s.song_id' }
};

function registerGallery({ app, database, handleError, baseSql, title, titleOrder, foldLatinSql, foldLatinText }) {
  // Shared by the card listing and the section queue so both use identical membership, filters and order.
  function prepare(req, res) {
    const mode = req.query.mode || 'albums';
    const groupBy = req.query.groupBy || Gallery.modes[mode]?.[0];
    if (typeof mode !== 'string' || !Object.hasOwn(Gallery.modes, mode) || !Gallery.modes[mode].includes(groupBy)) { res.status(400).json({ message: 'Invalid gallery mode or grouping.' }); return null; }
    const groupKey = req.query.group;
    if (groupKey !== undefined && (typeof groupKey !== 'string' || groupKey.length > 80)) { res.status(400).json({ message: 'Invalid gallery group.' }); return null; }
    const base = baseSql(mode, {});
    const sort = rules(req.query.sort);
    const extraSortFields = Gallery.sortFields[mode] || [];
    const countSort = sort.some((rule) => extraSortFields.some((field) => field.key === rule.field));
    // Only evaluate counts before pagination when they are needed for sorting.
    const source = countSort ? `SELECT b.*, ${artistCounts('b.id')} FROM (${base.sql}) b` : base.sql;
    const query = compile(mode, { search: req.query.search, filters: req.query.filters, sort, page: req.query.page, pageSize: 24 }, { arrays: base.arrays, extraSortFields, fold: foldLatinSql, foldText: foldLatinText });
    const order = sort.length ? query.order : 'lower(p.title) NULLS LAST, p.id';
    const matched = `SELECT p.*, g.key FROM (${source}) p CROSS JOIN LATERAL (${membership(mode, groupBy)}) g ${query.where}`;
    return { mode, groupBy, groupKey, countSort, query, order, matched };
  }

  app.get('/api/v1/gallery/queue', async (req, res) => {
    try {
      const prepared = prepare(req, res);
      if (!prepared) return;
      const { mode, groupKey, query, order, matched } = prepared;
      if (groupKey === undefined) return res.status(400).json({ message: 'A gallery group is required.' });
      const params = [...query.params, groupKey];
      const expansion = queueExpansion[mode];
      const tracks = await database.transaction(async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        await client.query("SET LOCAL statement_timeout = '15s'");
        const result = await client.query(`WITH matched AS (${matched}), ranked AS (SELECT p.id, row_number() OVER (ORDER BY ${order}) AS position FROM matched p WHERE key = $${params.length})
          SELECT s.song_id, btrim(s.audio) AS audio, ${title('song', 's.song_id')} AS title
          FROM ranked r ${expansion.join} WHERE NULLIF(btrim(s.audio), '') IS NOT NULL ORDER BY r.position${expansion.order}`, params);
        return result.rows;
      }, { readOnly: true });
      // A song shared by several albums or artists in one section is queued once, at its first position.
      const seen = new Set();
      const unique = tracks.filter((row) => !seen.has(row.song_id) && seen.add(row.song_id));
      res.json({ mode, group: groupKey, total: unique.length, tracks: unique.map((row) => ({ songId: row.song_id, title: row.title, audio: row.audio })) });
    } catch (error) { handleError(res, error); }
  });

  app.get('/api/v1/gallery', async (req, res) => {
    try {
      const prepared = prepare(req, res);
      if (!prepared) return;
      const { mode, groupBy, groupKey, countSort, query, order, matched } = prepared;
      const payload = await database.transaction(async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        await client.query("SET LOCAL statement_timeout = '15s'");
        const counts = await client.query(`WITH matched AS (${matched}) SELECT key, count(*)::int AS total FROM matched GROUP BY key`, query.params);
        let groups = Gallery.groups(groupBy, new Map(counts.rows.map((row) => [row.key, row.total])));
        if (groupKey !== undefined) groups = groups.filter((group) => group.key === groupKey);
        if (Object.hasOwn(Gallery.countryGroups, groupBy) && groups.length) {
          const names = await client.query(`SELECT c.country_code, (SELECT title FROM country_titles WHERE country_code = c.country_code ORDER BY ${titleOrder()} LIMIT 1) AS title FROM countries c WHERE country_code = ANY($1::text[])`, [groups.map((group) => group.key)]);
          const labels = new Map(names.rows.map((row) => [row.country_code, row.title ? `${row.country_code} · ${row.title}` : row.country_code]));
          groups = groups.map((group) => ({ ...group, label: labels.get(group.key) || group.label }));
        }
        const params = [...query.params];
        let condition = '';
        if (groupKey !== undefined) { params.push(groupKey); condition = `WHERE key = $${params.length}`; }
        const page = groupKey === undefined || query.page > Math.ceil((groups[0]?.total || 0) / 24) ? 1 : query.page;
        const first = (page - 1) * 24 + 1;
        const last = page * 24;
        const type = { albums: 'album', artists: 'artist', songs: 'song' }[mode];
        const artwork = mode === 'songs' ? `(SELECT al.artwork FROM album_tracks tr JOIN albums al USING(album_id) WHERE tr.song_id = a.song_id AND NULLIF(al.artwork, '') IS NOT NULL ORDER BY (al.album_type = 2) DESC, al.album_id LIMIT 1)` : 'a.artwork';
        const artists = mode === 'artists' ? 'NULL::text' : `(SELECT string_agg(${title('artist', 'ar.artist_id')}, ', ' ORDER BY ar.display_order) FROM ${type}_artists ar WHERE ar.${type}_id = a.${type}_id)`;
        const extra = mode === 'artists' ? `${countSort ? 'r.album_count, r.track_count' : artistCounts('a.artist_id')}, NULL::int AS year`
          : 'NULL::int AS album_count, NULL::int AS track_count, extract(year FROM a.release_date)::int AS year';
        const rows = groups.length ? (await client.query(`WITH matched AS (${matched}), ranked AS (SELECT p.*, row_number() OVER (PARTITION BY key ORDER BY ${order}) AS position FROM matched p ${condition})
          SELECT r.key, r.id, r.title, ${artwork} AS artwork, ${artists} AS artists, ${extra}
          FROM ranked r JOIN ${mode} a ON a.${type}_id = r.id WHERE r.position BETWEEN ${first} AND ${last} ORDER BY r.key, r.position`, params)).rows : [];
        return { mode, groupBy, groups: groups.map((group) => ({ key: group.key, label: group.label, depth: group.depth, total: group.total, page, pageSize: 24, rows: rows.filter((row) => row.key === group.key) })) };
      }, { readOnly: true });
      res.json(payload);
    } catch (error) { handleError(res, error); }
  });
}
module.exports = { registerGallery, membership };
