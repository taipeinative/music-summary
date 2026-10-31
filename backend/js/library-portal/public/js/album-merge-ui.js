function renderAlbumMergePreview(preview) {
  return renderAlbumMergeDetails(preview);
}

async function showAlbumMergeModal(detail) {
  const modal = $('song-preview-modal'), content = $('song-preview-content');
  const confirm = $('song-preview-confirm'), cancel = $('song-preview-cancel'), closeButton = $('song-preview-close');
  let targetId = '', preview = null, revision = 0, closed = false, saving = false, busy = false, searchRows = [];
  $('song-edit-clipboard-actions')?.classList.add('hidden');
  $('song-preview-title').textContent = `Album ${detail.id}`;
  $('song-preview-kicker').textContent = 'Merge Album';
  confirm.textContent = 'Complete Merge'; confirm.classList.remove('hidden'); cancel.textContent = 'Cancel';
  content.innerHTML = `<div class="song-preview-layout"><div class="song-preview-main">
    <div class="preview-status preview-status-pending" role="status" data-album-merge-status>Run Preview Merge to review the exact changes before completing.</div>
    <section class="preview-section"><h3>Target Album</h3><div class="preview-reference-row" data-reference-album-row>
      ${renderSearchInput('<input data-album-merge-target type="number" min="1" aria-label="Target album ID" placeholder="Target album ID">', 'album', 'Search target album')}
      <span class="preview-reference-label">Target album</span>
      <button type="button" class="preview-small-btn danger" data-album-merge-preview-button>Preview Merge</button>
    </div><p class="detail-empty-text">Merge this album into the target. Target fields and titles take priority; missing data is added, artists are combined, and tracks retain their disc/track positions. The source album will be deleted.</p></section><div data-album-merge-result></div>
    </div><aside id="preview-search-results" class="preview-search-results hidden"></aside></div>`;
  const input = content.querySelector('[data-album-merge-target]');
  const previewButton = content.querySelector('[data-album-merge-preview-button]');
  const status = content.querySelector('[data-album-merge-status]');
  const sync = () => {
    confirm.disabled = busy || !preview?.canMerge;
    previewButton.disabled = busy || !Number.isSafeInteger(Number(targetId)) || Number(targetId) <= 0;
    input.disabled = saving; cancel.disabled = closeButton.disabled = saving;
  };
  const invalidate = () => {
    revision++; targetId = input.value; preview = null;
    content.querySelector('.preview-reference-label').textContent = 'Target album';
    content.querySelector('[data-album-merge-result]').innerHTML = '';
    status.textContent = 'Run Preview Merge to review the exact changes before completing.'; sync();
  };
  sync(); openModalUi(modal); input.focus();
  return new Promise((resolve) => {
    const close = (value = false) => {
      if (saving || closed) return;
      closed = true; revision++;
      closeModalUi(modal);
      closeButton.removeEventListener('click', cancelMerge); cancel.removeEventListener('click', cancelMerge);
      confirm.removeEventListener('click', save); content.removeEventListener('click', click);
      input.removeEventListener('input', invalidate); document.removeEventListener('keydown', keydown);
      content.removeEventListener('scroll', positionPreviewSearchResults); window.removeEventListener('resize', positionPreviewSearchResults);
      confirm.disabled = cancel.disabled = closeButton.disabled = false; resolve(value);
    };
    const cancelMerge = () => close();
    const keydown = (event) => { if (event.key === 'Escape' && !modal.inert) close(); };
    const save = async () => {
      if (busy || !preview?.canMerge || Number(targetId) !== preview.targetAlbum.id) return;
      saving = busy = true; sync();
      try {
        const result = await fetchJson(`/api/v1/albums/${detail.id}/merge`, { method: 'POST', body: JSON.stringify({ targetAlbumId: Number(targetId), previewToken: preview.previewToken, reason: 'library-manager album merge' }) });
        saving = busy = false; close(result);
      } catch (error) {
        saving = busy = false; invalidate(); status.textContent = error.message;
      }
    };
    const click = async (event) => {
      const button = event.target.closest('button');
      if (!button || busy) return;
      if (button.matches('[data-preview-close-search]')) { closePreviewSearchPanel(); return; }
      if (button.matches('[data-preview-use-search]')) {
        const result = searchRows[Number(button.dataset.previewUseSearch)];
        if (result) { input.value = result.id; invalidate(); content.querySelector('.preview-reference-label').textContent = result.label; closePreviewSearchPanel(); }
        return;
      }
      const requestRevision = revision;
      try {
        if (button.matches('[data-album-merge-preview-button]')) {
          preview = null;
          content.querySelector('[data-album-merge-result]').innerHTML = '';
          busy = true; sync(); status.textContent = 'Loading preview…';
          const result = await fetchJson(`/api/v1/albums/${detail.id}/merge`, { method: 'POST', body: JSON.stringify({ targetAlbumId: Number(targetId), dryRun: true }) });
          if (closed || requestRevision !== revision) return;
          preview = result; content.querySelector('[data-album-merge-result]').innerHTML = renderAlbumMergePreview(preview);
          status.textContent = preview.canMerge ? 'Review the preview, then press Complete Merge.' : 'Resolve the conflicts before merging.';
        } else if (button.matches('[data-preview-search], [data-preview-side-search-run]')) {
          busy = true; sync();
          const query = button.matches('[data-preview-search]') ? input.value : content.querySelector('[data-preview-side-search-input]')?.value || '';
          searchRows = await searchPreviewSidePanel('album', query);
        }
      } catch (error) { if (!closed && requestRevision === revision) status.textContent = error.message; }
      finally { busy = false; if (!closed) sync(); }
    };
    closeButton.addEventListener('click', cancelMerge); cancel.addEventListener('click', cancelMerge); confirm.addEventListener('click', save);
    content.addEventListener('click', click); input.addEventListener('input', invalidate); document.addEventListener('keydown', keydown);
    content.addEventListener('scroll', positionPreviewSearchResults); window.addEventListener('resize', positionPreviewSearchResults);
  });
}

function bindAlbumMergeButton(detail) {
  const button = document.querySelector('[data-merge-album]');
  button?.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const result = await showAlbumMergeModal(detail);
      if (result) { await selectTableView('album'); await showTableDetail('album', result.targetAlbumId); }
    } catch (error) { portalError(error); }
    finally { button.disabled = false; }
  });
}
