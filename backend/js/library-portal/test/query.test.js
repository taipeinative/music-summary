const test = require('node:test');
const assert = require('node:assert/strict');
const { compile } = require('../src/query');
const { restore, title, duration, locales, role } = require('../public/js/portal-model');

test('Locale presentation keeps primary first, separates secondary languages, and leaves data unchanged', () => {
  const values = [{ locale: 2, isPrimary: false }, { locale: 32768, isPrimary: true }, { localeValue: 64, is_primary: false }];
  assert.equal(locales(values, { 2: 'en', 32768: 'zh-hant', 64: 'ja' }), 'zh-hant; en; ja');
  assert.equal(values[0].locale, 2); assert.equal(locales([], {}), '-');
  assert.equal(role(0), 'main'); assert.equal(role(1), 'featured'); assert.equal(role('REMIX'), 'remix');
});
test('Preferences reset major versions and retain values while filling minor defaults', () => {
  assert.equal(restore('{bad').view, 'songs');
  assert.equal(restore({ version: '2.0', theme: 'red' }).theme, 'blue');
  const value = restore({ version: '1.9', theme: 'red', view: 'missing' });
  assert.equal(value.theme, 'red'); assert.equal(value.pinned, false); assert.equal(value.view, 'songs'); assert.equal(value.version, '1.3');
  assert.equal(value.showResolvedIssueCount, false);
  assert.equal(restore({ version: '1.2', showResolvedIssueCount: true }).showResolvedIssueCount, true);
  assert.equal(restore({ version: '1.2', showResolvedIssueCount: 'false' }).showResolvedIssueCount, false);
  assert.equal(value.autoEditMetadata, false);
  assert.equal(restore({ version: '1.1', autoEditMetadata: true }).autoEditMetadata, true);
  assert.equal(restore({ version: '1.1', autoEditMetadata: 'false' }).autoEditMetadata, false);
  assert.equal(value.highContrast, false, 'Older saved preferences start without high contrast');
  assert.equal(restore({ version: '1.3', highContrast: true }).highContrast, true);
  assert.equal(restore({ version: '1.3', highContrast: 'true' }).highContrast, false);
  assert.equal(restore({ version: '1.1', view: 'gallery' }).view, 'gallery');
});
test('Multilingual selection follows the exact fallback chains', () => {
  const values = [{ locale: 'en', title: 'English' }, { locale: 'zh-hans', title: '简体' }, { locale: 'zh', title: '中文' }, { locale: 1, title: 'Original', fallback: true }];
  assert.equal(title(values, 'original'), 'Original'); assert.equal(title(values, 'chinese'), '简体'); assert.equal(title(values, 'english'), 'English');
  assert.equal(title(values.filter((v) => v.locale !== 'en'), 'english'), 'Original');
});
test('Query compiler binds values and rejects injected fields, operators and invalid input', () => {
  const q = compile('songs', { filters: [{ field: 'title', operator: 'is', value: "x'; DROP TABLE songs; --" }] });
  assert.equal(q.params.length, 1); assert.ok(!q.where.includes('DROP'));
  for (const filters of [[{ field: 'DROP', value: 1 }], [{ field: 'id', operator: 'or', value: 1 }], [{ field: 'release_date', operator: 'eq', value: '2024-02-30' }]]) assert.throws(() => compile('songs', { filters }));
  assert.throws(() => compile('artists', { sort: [{ field: 'has_member', direction: 'asc' }] }));
});
test('Duration accepts minutes:seconds and provides strict subsecond tolerance', () => {
  assert.equal(duration('3:05'), 185000); assert.throws(() => duration('3:99'));
  assert.match(compile('songs', { filters: [{ field: 'duration', operator: 'eq', value: '3:00' }] }).where, /< 1000/);
});
test('Mapping defaults and Category retain explicit Status precedence', () => {
  assert.match(compile('mappings', {}).where, /status = 1/);
  assert.match(compile('mappings', { filters: [{ field: 'category', value: 'incoming' }] }).where, /source_type = 1/);
  assert.doesNotMatch(compile('mappings', { filters: [{ field: 'category', value: 'pending' }, { field: 'status', value: '2' }] }).where, /status = 0/);
});

test('Entry Group Status accepts only its enum and binds group predicates independently of mapping status', () => {
  for (const value of ['CONFIRMED', 'PENDING', 'REJECTED', 'MAPPED', 'UNMAPPED']) {
    const query = compile('entries', { filters: [{ field: 'group_status', value }] }, { arrays: ['group_status'] });
    assert.deepEqual(query.params, [value]);
    assert.match(query.where, /unnest\(p\.group_status\)/);
    assert.doesNotMatch(query.where, /unnest\(p\.status\)/);
  }
  for (const value of ['INVALID', "CONFIRMED' OR true --", '', null]) assert.throws(() => compile('entries', { filters: [{ field: 'group_status', value }] }), /Invalid Group Status/);
});
test('Missing filter selects rows that fail a Library care check, using the shared SQL', () => {
  const { missingPredicate } = require('../src/care');
  const where = (resource, value, extra = {}) => compile(resource, { filters: JSON.stringify([{ field: 'missing', operator: 'eq', value }]), ...extra });
  const songs = where('songs', 'authority');
  assert.equal(songs.where, `WHERE ${missingPredicate('songs', 'authority')}`);
  assert.match(songs.where, /NOT COALESCE\(\(EXISTS \(SELECT 1 FROM song_authorities x WHERE x\.song_id = p\.song_id\)\), false\)/);
  assert.deepEqual(songs.params, [], 'Option keys pick fixed SQL; nothing user-typed reaches the query');
  // A scoped check also requires the scope: confirmed groups lacking a canonical song.
  assert.match(where('entry-groups', 'confirmed_song', { includeConfirmed: 'true' }).where, /\(p\.status = 1\) AND NOT COALESCE\(\(p\.canonical_song_id IS NOT NULL\), false\)/);
  // Combines with other filters (AND), and two Missing rules mean both checks fail.
  const both = compile('albums', { filters: JSON.stringify([{ field: 'missing', value: 'authority' }, { field: 'missing', value: 'artwork' }, { field: 'id', operator: 'gt', value: '5' }]) });
  assert.equal(both.where.split(' AND NOT ').length, 3);
  assert.match(both.where, /p\.id > \$1$/);
  // Every option of every list compiles.
  const { fields } = require('../public/js/portal-model');
  for (const [resource, catalog] of Object.entries(fields)) for (const field of catalog.filter((f) => f.type === 'missing')) {
    for (const value of Object.keys(field.options)) assert.ok(where(resource, value).where.includes('NOT COALESCE'), `${resource}:${value}`);
  }
  // Rejections: an option from another list, unknown or prototype keys, other operators, sorting, lists without Missing.
  for (const [resource, value] of [['songs', 'tracks'], ['albums', 'genre'], ['songs', 'toString'], ['songs', '__proto__'], ['songs', ''], ['songs', 'authority; DROP TABLE songs']]) {
    assert.throws(() => where(resource, value), /Invalid Missing filter/, `${resource}:${value}`);
  }
  assert.throws(() => compile('songs', { filters: JSON.stringify([{ field: 'missing', operator: 'ne', value: 'authority' }]) }), /Invalid Missing filter/);
  assert.throws(() => compile('songs', { sort: JSON.stringify([{ field: 'missing', direction: 'asc' }]) }), /Invalid sort/);
  for (const resource of ['mappings', 'issues', 'sources', 'history']) assert.throws(() => where(resource, 'reviewed'), /Unknown filter field/, resource);
  assert.equal(missingPredicate('songs', 'nope'), null);
  assert.equal(missingPredicate('mappings', 'reviewed'), null, 'Mappings use the Status filter instead');
});
