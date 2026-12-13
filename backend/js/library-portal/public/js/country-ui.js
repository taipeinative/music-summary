function renderArtistLocations(countries) {
  if (!countries?.length) return '-';
  return `<div class="detail-extra-list authority-list">${countries.map((row) => `<div class="authority-row"><span class="authority-source">${row.relation === 0 ? 'Based in' : 'From'}</span><span class="authority-code"><button type="button" class="country-link" data-country-code="${escapeHtml(row.countryCode)}">${escapeHtml(row.title || row.countryCode)}</button></span></div>`).join('')}</div>`;
}
function bindCountryLinks() {
  $('detail-content').querySelectorAll('[data-country-code]').forEach((button) => button.onclick = () => portalOpenRecord('countries', button.dataset.countryCode).catch(portalError));
}
// Location rows (Based in / From + country code), shared by the artist editor and the song creation panel's artist cards.
// Rows are sorted by code with empty rows last; collectCountryRows reads them back from one [data-country-list].
function renderArtistCountryRows(rows) {
  const countries = [...(rows || [])].sort((a, b) => Number(!a.countryCode) - Number(!b.countryCode) || (a.countryCode || '').localeCompare(b.countryCode || '') || (a.relation ?? 2) - (b.relation ?? 2));
  return `<div data-country-list>${countries.map((row) => `<div class="country-edit-row" data-country-row>${renderIconButton('search', 'Search country').replace('data-preview-search', 'data-preview-search="country"')}<select data-country-relation aria-label="Location type">${renderEnumOptions({ 0: 'Based in', 1: 'From' }, row.relation ?? '')}<option value="" ${![0, 1].includes(row.relation) ? 'selected' : ''}>Choose type</option></select><input type="text" data-country-code aria-label="Country code" maxlength="2" placeholder="Country code" value="${escapeHtml(row.countryCode || '')}"><button type="button" class="preview-icon-btn danger" data-remove-country aria-label="Remove location">×</button></div>`).join('')}</div><button type="button" class="preview-add-btn" data-add-country>Add Location</button>`;
}
function renderArtistCountryEditor(detail) {
  return `<section class="preview-section"><h3>Location</h3>${renderArtistCountryRows(detail.countries)}</section>`;
}
function collectCountryRows(list) {
  return [...(list?.querySelectorAll(':scope > [data-country-row]') || [])].map((row) => ({ countryCode: row.querySelector('[data-country-code]').value.trim().toUpperCase(), relation: row.querySelector('[data-country-relation]').value === '' ? null : Number(row.querySelector('[data-country-relation]').value) }));
}
function collectArtistCountries(content) {
  return collectCountryRows(content.querySelector('[data-country-list]'));
}
async function portalCountryDetail(code, request) {
  const detail = await fetchJson(`/api/v1/countries/${encodeURIComponent(code)}`);
  if (request !== portalDetailRequest) return;
  $('detail-content').innerHTML = `<div class="detail-panel-header"><span>Country ${escapeHtml(detail.countryCode)}</span><div class="detail-panel-actions">${renderIconButton('edit-country', 'Edit country').replace('data-preview-edit-country', 'data-edit-country')}</div></div>${renderSingleItem('Country Code', detail.countryCode)}${renderSingleItem('Titles', renderExpandedTitles(detail.titles), { html: true })}`;
  $('detail-content').querySelector('[data-edit-country]').onclick = () => portalEditCountry(detail);
  await Promise.all([0, 1].map((relation) => portalCountryArtists(code, relation, request)));
}
async function portalCountryArtists(code, relation, request) {
  const label = relation === 0 ? 'Based in' : 'From';
  const section = document.createElement('section');
  section.className = 'country-artists detail-single-item';
  section.innerHTML = `<span class="detail-label">${label}</span><div class="detail-single-value"><div data-country-artists></div><p class="meta" data-status role="status">Loading…</p><button type="button" class="secondary-btn" data-more hidden>Load more</button></div>`;
  $('detail-content').append(section);
  const list = section.querySelector('[data-country-artists]');
  const status = section.querySelector('[data-status]');
  const more = section.querySelector('[data-more]');
  let rows = [], cursor = 0, loading = false;
  const current = () => section.isConnected && request === portalDetailRequest;
  const load = async () => {
    if (loading || !current()) return;
    loading = true; more.disabled = true; status.hidden = false; status.textContent = 'Loading…';
    try {
      const data = await fetchJson(`/api/v1/countries/${encodeURIComponent(code)}/artists?relation=${relation}&after=${cursor}`);
      if (!current()) return;
      const seen = new Set(rows.map((row) => row.artist_id));
      rows = rows.concat(data.rows.filter((row) => !seen.has(row.artist_id)));
      cursor = data.nextCursor;
      list.innerHTML = rows.length ? renderArtistLinks(rows) : '<p class="meta">No artists</p>';
      list.querySelectorAll('[data-artist-id]').forEach((button) => {
        button.onclick = () => { hideArtistArtworkPreview(); portalOpenRecord('artists', Number(button.dataset.artistId)).catch(portalError); };
        bindArtistArtworkPreview(button);
      });
      status.textContent = ''; status.hidden = true;
      more.textContent = `Load more (${rows.length} of ${data.total})`;
      more.hidden = cursor === null;
    } catch (error) {
      if (!current()) return;
      status.textContent = error.message;
      more.textContent = 'Retry'; more.hidden = false;
    } finally { loading = false; more.disabled = false; }
  };
  more.onclick = load;
  await load();
}
function portalEditCountry(detail = null) {
  let titles = detail?.titles?.map((row) => ({ ...row })) || [{ locale: 2, title: '', fallback: true }];
  const modal = portalModal(detail ? 'Edit Country' : 'Add Country', `<div class="portal-filter-body"><label>Country Code<input class="country-code-input" data-code aria-label="Country Code" maxlength="2" value="${escapeHtml(detail?.countryCode || '')}" placeholder="TW"></label><h3>Titles</h3><div data-country-titles></div><button type="button" class="secondary-btn" data-add-title>Add Title</button><p data-error role="alert" class="form-message"></p></div>`, '<button type="button" class="secondary-btn" data-cancel>Cancel</button><button type="button" class="primary-btn" data-save>Save</button>', { showClose: false });
  const list = modal.querySelector('[data-country-titles]');
  const read = () => [...list.children].map((row) => ({ locale: Number(row.querySelector('[data-locale]').value), title: row.querySelector('[data-title]').value, fallback: row.querySelector('[data-fallback]').checked }));
  const render = () => {
    list.innerHTML = titles.map((row) => `<div class="country-title-row"><select data-locale aria-label="Title locale">${renderEnumOptions(Object.fromEntries(Object.entries(enumLabels.locale).filter(([code]) => Number(code) > 1)), row.localeValue ?? row.locale)}</select><input data-title aria-label="Title" value="${escapeHtml(row.title)}"><label class="preview-inline-option"><input type="radio" name="country-fallback" data-fallback ${row.fallback ? 'checked' : ''}>Fallback</label><button type="button" class="preview-icon-btn danger" data-remove-title aria-label="Remove title">×</button></div>`).join('');
    list.querySelectorAll('[data-remove-title]').forEach((button) => button.onclick = () => button.parentElement.remove());
  };
  render();
  modal.querySelector('[data-add-title]').onclick = () => { titles = [...read(), { locale: 2, title: '', fallback: !list.children.length }]; render(); };
  modal.querySelector('[data-cancel]').onclick = () => { closeModalUi(modal); modal.remove(); };
  modal.querySelector('[data-save]').onclick = async () => {
    const save = modal.querySelector('[data-save]'); save.disabled = true;
    try {
      const result = await fetchJson('/api/v1/countries' + (detail ? '/' + encodeURIComponent(detail.countryCode) : ''), { method: detail ? 'PATCH' : 'POST', body: JSON.stringify({ detail: { countryCode: modal.querySelector('[data-code]').value.trim(), titles: read() } }) });
      closeModalUi(modal); modal.remove();
      await loadSummary(); await portalOpenRecord('countries', result.id);
    } catch (error) { if (modal.isConnected) modal.querySelector('[data-error]').textContent = error.message; else portalError(error); }
    finally { save.disabled = false; }
  };
  modal.querySelector('[data-code]').focus();
}
