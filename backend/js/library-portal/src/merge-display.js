async function artistMergeDisplay(client, sourceId, targetId, aliases, authorities, titleOrder) {
  const titles = (await client.query('SELECT * FROM artist_titles WHERE artist_id = $1 ORDER BY fallback DESC, locale', [targetId])).rows;
  const existingAliases = (await client.query('SELECT alias FROM artist_alias WHERE artist_id = $1 ORDER BY alias', [targetId])).rows;
  const existingAuthorities = (await client.query('SELECT authority, authority_code AS code FROM artist_authorities WHERE artist_id = $1 ORDER BY authority, authority_code', [targetId])).rows;
  const relations = (await client.query(`SELECT * FROM artist_relations
    WHERE artist_id = ANY($1::int[]) OR ref_artist_id = ANY($1::int[])
    ORDER BY artist_id, ref_artist_id, relation_to_ref`, [[sourceId, targetId]])).rows;
  const kept = relations.filter((row) => row.artist_id !== sourceId && row.ref_artist_id !== sourceId);
  const moved = relations.filter((row) => row.artist_id === sourceId || row.ref_artist_id === sourceId);
  const key = (row) => `${row.artist_id}:${row.ref_artist_id}:${row.relation_to_ref}`;
  const seen = new Set(kept.map(key));
  const relationRows = kept.map((row) => ({ ...row, action: 'keep' }));
  for (const row of moved) {
    const next = { ...row, artist_id: row.artist_id === sourceId ? targetId : row.artist_id,
      ref_artist_id: row.ref_artist_id === sourceId ? targetId : row.ref_artist_id };
    const duplicate = seen.has(key(next)) || next.artist_id === next.ref_artist_id;
    if (!duplicate) seen.add(key(next));
    relationRows.push({ ...next, action: duplicate ? 'skip-duplicate' : 'add' });
  }
  const ids = [...new Set(relationRows.map((row) => row.artist_id === targetId ? row.ref_artist_id : row.artist_id))];
  const names = (await client.query(`SELECT a.artist_id, (SELECT title FROM artist_titles WHERE artist_id = a.artist_id ORDER BY ${titleOrder} LIMIT 1) AS title
    FROM artists a WHERE artist_id = ANY($1::int[])`, [ids])).rows;
  return { titles, aliases: [...existingAliases.map((row) => ({ ...row, action: 'keep' })), ...aliases],
    authorities: [...existingAuthorities.map((row) => ({ ...row, action: 'keep' })), ...authorities],
    relations: relationRows.map((row) => {
      const id = row.artist_id === targetId ? row.ref_artist_id : row.artist_id;
      return { ...row, id, title: names.find((item) => item.artist_id === id)?.title || `Artist ${id}`,
        direction: row.artist_id === targetId ? 'outgoing' : 'incoming' };
    }) };
}
module.exports = { artistMergeDisplay };
