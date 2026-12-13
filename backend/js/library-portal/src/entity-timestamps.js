const tables = require('./audit-tables.json');

// Child records are part of the entity's metadata, even when its main row did
// not change. Use the same transaction snapshots as the audit (also in Python).
const entities = {
  artists: {
    key: 'artist_id',
    owners: {
      artists: ['artist_id'], artist_titles: ['artist_id'], artist_alias: ['artist_id'],
      artist_authorities: ['artist_id'], artist_relations: ['artist_id', 'ref_artist_id'],
      artist_countries: ['artist_id'],
      album_artists: ['artist_id'], song_artists: ['artist_id']
    }
  },
  albums: {
    key: 'album_id',
    owners: {
      albums: ['album_id'], album_titles: ['album_id'], album_authorities: ['album_id'],
      album_artists: ['album_id'], album_tracks: ['album_id'], album_track_counts: ['album_id']
    }
  },
  // Play counts and entry mappings are listening data, not song metadata.
  songs: {
    key: 'song_id',
    owners: {
      songs: ['song_id'], song_titles: ['song_id'], song_artists: ['song_id'],
      song_authorities: ['song_id'], song_locales: ['song_id'], album_tracks: ['song_id']
    }
  }
};

async function touchEntityTimestamps(client) {
  for (const [entity, { key, owners }] of Object.entries(entities)) {
    const changed = Object.entries(owners).map(([table, columns]) => {
      const join = tables[table].map((column) => `o.${column} = n.${column}`).join(' AND ');
      const values = columns.flatMap((column) => [`(o.${column})`, `(n.${column})`]).join(', ');
      const before = table === entity ? "(to_jsonb(o) - 'updated_at')" : 'to_jsonb(o)';
      const after = table === entity ? "(to_jsonb(n) - 'updated_at')" : 'to_jsonb(n)';
      return `SELECT owner.id FROM audit_before_${table} o FULL JOIN public.${table} n ON ${join}
        CROSS JOIN LATERAL (VALUES ${values}) AS owner(id)
        WHERE ${before} IS DISTINCT FROM ${after}`;
    }).join(' UNION ');
    // New entities already receive their timestamp from the database default.
    await client.query(`UPDATE public.${entity} SET updated_at = now()
      WHERE ${key} IN (${changed})
        AND ${key} IN (SELECT ${key} FROM audit_before_${entity})`);
  }
}

module.exports = { touchEntityTimestamps };
