/* İxrac pəncərəsi (Plan W1-8, §4.1): format, dövr və seçim; confirm() yoxdur. Fayl serverdə yığılır
   (GET /api/results/{id}/export), brauzer sadəcə linki açır. */
let resultIdentifier = null;
let lastFocused = null;
let closeTimer = 0;

function chosen(name) { return document.querySelector(`#export-form input[name="${name}"]:checked`).value; }

function updateLink() {
  const link = document.getElementById('export-download');
  if (!resultIdentifier) { link.removeAttribute('href'); return; }
  const query = new URLSearchParams({ format: chosen('format'), granularity: chosen('granularity'), scope: chosen('scope') });
  link.href = `/api/results/${resultIdentifier}/export?${query}`;
}

export function setExportResult(identifier) { resultIdentifier = identifier; updateLink(); }

export function openExportDialog(trigger) {
  const modal = document.getElementById('export-modal');
  lastFocused = trigger || document.activeElement;
  clearTimeout(closeTimer);
  updateLink();
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add('is-open'));
  document.querySelector('#export-form input:checked').focus();
}

function closeExportDialog() {
  const modal = document.getElementById('export-modal');
  modal.classList.remove('is-open');
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => { modal.hidden = true; }, document.documentElement.classList.contains('motion-off') ? 0 : 220);
  if (lastFocused && lastFocused.focus) { lastFocused.focus(); }
}

export function initExportDialog() {
  const modal = document.getElementById('export-modal');
  document.getElementById('export-form').addEventListener('change', updateLink);
  modal.addEventListener('click', (event) => { if (event.target === modal || event.target.closest('[data-close-export]')) { closeExportDialog(); } });
  document.getElementById('export-download').addEventListener('click', () => { setTimeout(closeExportDialog, 150); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !modal.hidden) { closeExportDialog(); } });
  document.addEventListener('click', (event) => { const button = event.target.closest('[data-open-export]'); if (button) { openExportDialog(button); } });
}
