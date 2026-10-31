const enums = require('./enums.json');

function fail(message, status = 400) { const error = new Error(message); error.status = status; throw error; }
function countryCode(value) {
  if (typeof value !== 'string' || !/^[A-Z]{2}$/.test(value)) fail('Country code must be two uppercase ASCII letters.');
  return value;
}
function normalizeCountry(input) {
  const code = countryCode(input?.countryCode ?? input?.country_code);
  if (!Array.isArray(input?.titles) || !input.titles.length) fail('At least one country name is required.');
  const seen = new Set();
  const titles = input.titles.map((row) => {
    const locale = Number(row?.localeValue ?? row?.locale);
    if (!Object.hasOwn(enums.locale, locale) || locale <= 1) fail('Choose a known individual language for each country name.');
    if (seen.has(locale)) fail('Country name languages must be unique.');
    seen.add(locale);
    if (typeof row.title !== 'string' || !row.title.trim()) fail('Country names cannot be blank.');
    if (typeof row.fallback !== 'boolean') fail('Each country name requires a fallback flag.');
    return { locale, title: row.title.trim(), fallback: row.fallback };
  });
  if (titles.filter((row) => row.fallback).length !== 1) fail('Exactly one fallback country name is required.');
  return { code, titles };
}
async function syncArtistCountries(client, artistId, countries) {
  // Omission means preserve: older editors and imports do not send this field.
  if (countries === undefined) return;
  if (!Array.isArray(countries)) fail('Location must be a list.');
  const next = new Map();
  for (const row of countries) {
    if (![0, 1].includes(row?.relation)) fail('Location type must be Based in or From.');
    const code = countryCode(row.countryCode ?? row.country_code);
    next.set(`${row.relation}:${code}`, { code, relation: row.relation });
  }
  const codes = [...new Set([...next.values()].map((row) => row.code))];
  const found = await client.query('SELECT country_code FROM countries WHERE country_code = ANY($1::text[])', [codes]);
  if (found.rows.length !== codes.length) fail('A selected country no longer exists.', 409);
  const old = await client.query('SELECT relation, country_code FROM artist_countries WHERE artist_id = $1 FOR UPDATE', [artistId]);
  for (const row of old.rows) if (!next.has(`${row.relation}:${row.country_code}`)) {
    await client.query('DELETE FROM artist_countries WHERE artist_id = $1 AND relation = $2 AND country_code = $3', [artistId, row.relation, row.country_code]);
  }
  for (const row of next.values()) await client.query('INSERT INTO artist_countries(artist_id, relation, country_code) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [artistId, row.relation, row.code]);
}

function registerCountries({ app, database, queryDatabase, handleError, titleOrder, normalizeTextForDb }) {
  const titlesSql = `COALESCE((SELECT jsonb_agg(jsonb_build_object('localeValue', locale, 'locale', locale, 'title', title, 'fallback', fallback) ORDER BY fallback DESC, locale) FROM country_titles WHERE country_code = c.country_code), '[]'::jsonb)`;
  const displayTitle = () => `(SELECT title FROM country_titles WHERE country_code = c.country_code ORDER BY ${titleOrder()} LIMIT 1)`;
  app.get('/api/v1/countries/options', async (req, res) => {
    try {
      const search = req.query.search ?? '';
      if (typeof search !== 'string' || search.length > 200) fail('Invalid country search.');
      res.json(await queryDatabase(`SELECT c.country_code, COALESCE(${displayTitle()}, c.country_code) AS title FROM countries c
        WHERE strpos(lower(c.country_code), lower($1)) > 0 OR EXISTS(SELECT 1 FROM country_titles t WHERE t.country_code = c.country_code AND strpos(lower(t.title), lower($1)) > 0)
        ORDER BY c.country_code`, [search.trim()]));
    }
    catch (error) { handleError(res, error); }
  });
  app.get('/api/v1/countries/locate/:code', async (req, res) => {
    try {
      const code = countryCode(req.params.code);
      const size = Number(req.query.pageSize || 100);
      if (!Number.isInteger(size) || size < 1 || size > 500) fail('Invalid page size.');
      const rows = await queryDatabase('SELECT position FROM (SELECT country_code, row_number() OVER(ORDER BY country_code) AS position FROM countries) c WHERE country_code = $1', [code]);
      if (!rows.length) fail('Country not found.', 404);
      res.json({ page: Math.ceil(Number(rows[0].position) / size) });
    } catch (error) { handleError(res, error); }
  });
  app.get('/api/v1/countries/:code', async (req, res) => {
    try {
      const rows = await queryDatabase(`SELECT c.country_code AS id, c.country_code AS "countryCode", ${titlesSql} AS titles FROM countries c WHERE country_code = $1`, [countryCode(req.params.code)]);
      if (!rows.length) fail('Country not found.', 404);
      res.json({ type: 'country', ...rows[0], titles: rows[0].titles.map((row) => ({ ...row, locale: enums.locale[row.localeValue] || String(row.localeValue) })) });
    } catch (error) { handleError(res, error); }
  });
  app.get('/api/v1/countries/:code/artists', async (req, res) => {
    try {
      const code = countryCode(req.params.code);
      const relation = req.query.relation;
      const after = req.query.after ?? '0';
      if (!['0', '1'].includes(relation)) fail('Choose Based in or From.');
      if (typeof after !== 'string' || !/^\d+$/.test(after) || !Number.isSafeInteger(Number(after))) fail('Invalid artist cursor.');
      const pageSize = 25;
      const payload = await database.transaction(async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        if (!(await client.query('SELECT 1 FROM countries WHERE country_code = $1', [code])).rows.length) fail('Country not found.', 404);
        const total = (await client.query('SELECT count(*)::int AS total FROM artist_countries WHERE country_code = $1 AND relation = $2', [code, relation])).rows[0].total;
        const found = (await client.query(`SELECT ac.artist_id, a.artwork, (SELECT title FROM artist_titles WHERE artist_id = ac.artist_id ORDER BY ${titleOrder()} LIMIT 1) AS title
          FROM artist_countries ac JOIN artists a ON a.artist_id = ac.artist_id WHERE country_code = $1 AND relation = $2 AND ac.artist_id > $3::bigint
          ORDER BY ac.artist_id LIMIT $4`, [code, relation, after, pageSize + 1])).rows;
        const rows = found.slice(0, pageSize);
        return { rows, total, pageSize, nextCursor: found.length > pageSize ? rows.at(-1).artist_id : null };
      }, { readOnly: true });
      res.json(payload);
    } catch (error) { handleError(res, error); }
  });
  const save = (creating) => async (req, res) => {
    try {
      const plan = normalizeCountry(req.body?.detail ?? req.body);
      const oldCode = creating ? null : countryCode(req.params.code);
      await database.transaction(async (client) => {
        if (!creating && !(await client.query('SELECT country_code FROM countries WHERE country_code = $1 FOR UPDATE', [oldCode])).rows.length) fail('Country not found.', 404);
        if (creating || oldCode !== plan.code) {
          if ((await client.query('SELECT 1 FROM countries WHERE country_code = $1', [plan.code])).rows.length) fail('Country code already exists.', 409);
          await client.query('INSERT INTO countries(country_code) VALUES($1)', [plan.code]);
        }
        // Insert a new parent before moving references: the schema has immediate FKs.
        if (!creating && oldCode !== plan.code) {
          await client.query('UPDATE artist_countries SET country_code = $2 WHERE country_code = $1', [oldCode, plan.code]);
          await client.query('DELETE FROM country_titles WHERE country_code = $1', [oldCode]);
          await client.query('DELETE FROM countries WHERE country_code = $1', [oldCode]);
        }
        await client.query('DELETE FROM country_titles WHERE country_code = $1', [plan.code]);
        for (const row of plan.titles) await client.query('INSERT INTO country_titles(country_code, fallback, locale, normalized_title, title) VALUES($1,$2,$3,$4,$5)', [plan.code, row.fallback, row.locale, normalizeTextForDb(row.title), row.title]);
      });
      res.status(creating ? 201 : 200).json({ id: plan.code });
    } catch (error) { handleError(res, error); }
  };
  app.post('/api/v1/countries', save(true));
  app.patch('/api/v1/countries/:code', save(false));
}
module.exports = { registerCountries, syncArtistCountries, normalizeCountry };
