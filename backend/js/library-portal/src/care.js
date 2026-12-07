// Library care checks, defined once. Stats counts the rows that pass each check; the list views'
// Missing filter selects the rows in scope that fail it. Both use the same SQL, so a Stats count
// and the filtered list always agree.
//
// pass(r) / scope(r) receive a row alias whose columns include the entity's base table columns:
// the base table itself in Stats, and the list projection `p` (which selects the base row's columns) in filters.
const filled = (column) => `NULLIF(btrim(${column}), '') IS NOT NULL`;
const any = (table, key) => (r) => `EXISTS (SELECT 1 FROM ${table} x WHERE x.${key} = ${r}.${key})`;

const CARE_CHECKS = {
  songs: {
    resource: 'songs',
    table: 'songs',
    checks: {
      authority: { pass: any('song_authorities', 'song_id') },
      artist: { pass: any('song_artists', 'song_id') },
      album: { pass: any('album_tracks', 'song_id') },
      release_date: { pass: (r) => `${r}.release_date IS NOT NULL` },
      genre: { pass: (r) => `${r}.genre_tag <> 0` },
      // UND (1) is not a language; ZXX (0, no linguistic content) is a valid answer.
      language: { pass: (r) => `EXISTS (SELECT 1 FROM song_locales x WHERE x.song_id = ${r}.song_id AND x.locale IS NOT NULL AND x.locale <> 1)` },
      vocal: { pass: (r) => `${r}.vocal <> 4` },
      audio: { pass: (r) => filled(`${r}.audio`) },
      artwork: { pass: (r) => `EXISTS (SELECT 1 FROM album_tracks t JOIN albums x USING (album_id) WHERE t.song_id = ${r}.song_id AND ${filled('x.artwork')})` },
      plays: { pass: any('song_play_counts', 'song_id') }
    }
  },
  albums: {
    resource: 'albums',
    table: 'albums',
    checks: {
      authority: { pass: any('album_authorities', 'album_id') },
      // A Compilation may have no album artist; only other album types need one.
      artist: { pass: (r) => `(${r}.album_type = 3 OR EXISTS (SELECT 1 FROM album_artists x WHERE x.album_id = ${r}.album_id))` },
      tracks: { pass: any('album_tracks', 'album_id') },
      release_date: { pass: (r) => `${r}.release_date IS NOT NULL` },
      artwork: { pass: (r) => filled(`${r}.artwork`) }
    }
  },
  artists: {
    resource: 'artists',
    table: 'artists',
    checks: {
      authority: { pass: any('artist_authorities', 'artist_id') },
      location: { pass: any('artist_countries', 'artist_id') },
      artwork: { pass: (r) => filled(`${r}.artwork`) },
      // Referenced by a song, an album, or an artist relation on either side. An artist kept only for a relation
      // (e.g. a group's member) is fine; titles, aliases, authorities and locations are its own data, not references.
      referenced: { pass: (r) => `(EXISTS (SELECT 1 FROM song_artists x WHERE x.artist_id = ${r}.artist_id) OR EXISTS (SELECT 1 FROM album_artists x WHERE x.artist_id = ${r}.artist_id) OR EXISTS (SELECT 1 FROM artist_relations x WHERE x.artist_id = ${r}.artist_id OR x.ref_artist_id = ${r}.artist_id))` }
    }
  },
  countries: {
    resource: 'countries',
    table: 'countries',
    checks: { artist: { pass: any('artist_countries', 'country_code') } }
  },
  entries: {
    resource: 'entries',
    table: 'entries',
    checks: {
      mapped: { pass: (r) => `EXISTS (SELECT 1 FROM entry_mapping x WHERE x.entry_id = ${r}.entry_id AND x.status = 1)` },
      matched: { pass: (r) => `(EXISTS (SELECT 1 FROM entry_mapping x WHERE x.entry_id = ${r}.entry_id) OR EXISTS (SELECT 1 FROM entry_group_entries x WHERE x.entry_id = ${r}.entry_id))` }
    }
  },
  entry_groups: {
    resource: 'entry-groups',
    table: 'entry_group',
    checks: {
      reviewed: { pass: (r) => `${r}.status <> 0` },
      confirmed_song: { scope: (r) => `${r}.status = 1`, pass: (r) => `${r}.canonical_song_id IS NOT NULL` }
    }
  },
  // Mappings and issues have no Missing filter: their fix links use the existing Status filter and
  // the default unresolved Issue list.
  entry_mappings: { table: 'entry_mapping', checks: { reviewed: { pass: (r) => `${r}.status <> 0` } } },
  issues: { table: 'entry_issues', checks: { resolved: { pass: (r) => `${r}.resolved_at IS NOT NULL` } } }
};

// Stats: one query per entity. A scoped check also reports its denominator as `<key>_of`.
function careSql(entity) {
  const { table, checks } = CARE_CHECKS[entity];
  const columns = Object.entries(checks).flatMap(([key, { pass, scope }]) => (scope
    ? [`count(*) FILTER (WHERE ${scope('r')})::int AS ${key}_of`, `count(*) FILTER (WHERE (${scope('r')}) AND (${pass('r')}))::int AS ${key}`]
    : [`count(*) FILTER (WHERE ${pass('r')})::int AS ${key}`]));
  return `SELECT count(*)::int AS total, ${columns.join(', ')} FROM ${table} r`;
}

// List filter: rows in scope that fail the check. Returns null for an unknown resource or check.
function missingPredicate(resource, key, alias = 'p') {
  const entity = Object.values(CARE_CHECKS).find((item) => item.resource === resource);
  const check = entity && Object.hasOwn(entity.checks, key) ? entity.checks[key] : null;
  if (!check) return null;
  return `(${check.scope ? check.scope(alias) : 'true'}) AND NOT COALESCE((${check.pass(alias)}), false)`;
}

module.exports = { CARE_CHECKS, careSql, missingPredicate };
