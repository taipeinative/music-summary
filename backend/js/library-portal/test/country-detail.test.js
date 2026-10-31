const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Country artist batches retry without losing rows, block double clicks and ignore stale detail responses', async () => {
  const sections = [], pending = [], previewBindings = [];
  const context = vm.createContext({
    portalDetailRequest: 1,
    document: { createElement: () => {
      const controls = Object.fromEntries(['[data-country-artists]', '[data-status]', '[data-more]'].map((key) => [key, { querySelectorAll: () => [{ dataset: { artistId: '1', artistArtwork: '/favicon.svg' } }] }]));
      return { isConnected: true, controls, querySelector: (key) => controls[key] };
    } },
    $: () => ({ append: (section) => sections.push(section) }),
    fetchJson: (url) => new Promise((resolve, reject) => pending.push({ url, resolve, reject })),
    renderArtistLinks: (rows) => rows.map((row) => row.artist_id).join(','),
    bindArtistArtworkPreview: (button) => previewBindings.push(button),
    portalOpenRecord: () => { throw new Error('Unexpected navigation'); }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/country-ui.js'), 'utf8'), context);
  const load = vm.runInContext("portalCountryArtists('TW', 0, 1)", context);
  const section = sections[0], more = section.controls['[data-more]'], list = section.controls['[data-country-artists]'];
  await more.onclick(); assert.equal(pending.length, 1);
  pending[0].resolve({ rows: [{ artist_id: 1 }], total: 2, nextCursor: 1 }); await load;
  assert.equal(list.innerHTML, '1'); assert.equal(more.hidden, false);
  assert.equal(previewBindings.length, 1);
  const failed = more.onclick(); pending[1].reject(new Error('Connection lost')); await failed;
  assert.equal(list.innerHTML, '1'); assert.equal(more.textContent, 'Retry'); assert.equal(more.disabled, false);
  const retry = more.onclick(); assert.equal(pending[2].url, pending[1].url);
  pending[2].resolve({ rows: [{ artist_id: 2 }], total: 2, nextCursor: null }); await retry;
  assert.equal(list.innerHTML, '1,2'); assert.equal(more.hidden, true);
  assert.equal(previewBindings.length, 2, 'Appended rows receive the same artwork preview binding');
  const stale = vm.runInContext("portalCountryArtists('TW', 1, 1)", context);
  context.portalDetailRequest = 2;
  pending[3].resolve({ rows: [{ artist_id: 9 }], total: 1, nextCursor: null }); await stale;
  assert.equal(sections[1].controls['[data-country-artists]'].innerHTML, undefined);
});
