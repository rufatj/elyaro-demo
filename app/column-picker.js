/* Avtomatik tanıma alınmayanda: faylın ilk sətirləri göstərilir, sütunlar siyahıdan seçilir və analiz təkrarlanır. */
const FIELDS = [
  ['timestamp', 'Tarix (və ya tarix-saat) *'],
  ['hour', 'Saat (ayrıca sütundursa)'],
  ['consumption_kwh', 'Elektrik istehlakı *'],
  ['consumption_unit', 'İstehlakın vahidi'],
  ['temperature', 'Xarici temperatur *'],
  ['occupancy', 'İşçi sayı'],
  ['day_type', 'Gün növü (iş / qeyri-iş)'],
];
const UNITS = [['', 'başlıqdan tanınsın'], ['kWh', 'kVt·saat'], ['MWh', 'MVt·saat'], ['Wh', 'Vt·saat'], ['kW', 'güc, kVt'], ['reading', 'yığılan sayğac göstəricisi']];

const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

export function hideColumnPicker(container) {
  container.hidden = true;
  container.innerHTML = '';
}

export async function showColumnPicker(container, file, onChoose) {
  hideColumnPicker(container);
  const formData = new FormData();
  formData.append('dataset', file);
  let info;
  try {
    const response = await fetch('/api/inspect', { method: 'POST', body: formData });
    if (!response.ok) { return; }
    info = await response.json();
  } catch (error) { return; }
  if (info.columns.length < 2) { return; }

  const select = ([key, title]) => {
    const options = key === 'consumption_unit' ? UNITS : [['', '—'], ...info.columns.map((name) => [name, name])];
    const chosen = info.detected[key] || '';
    return '<label class="field">' + escapeHtml(title) + '<select data-field="' + key + '">' + options.map(([value, label]) =>
      '<option value="' + escapeHtml(value) + '"' + (value === chosen ? ' selected' : '') + '>' + escapeHtml(label) + '</option>').join('') + '</select></label>';
  };
  const rows = [info.preview.headers, ...info.preview.rows];
  container.innerHTML =
    '<h2>Sütunları əl ilə seçin</h2>' +
    '<p class="muted small">Faylın ' + (info.sheet ? '«' + escapeHtml(info.sheet) + '» vərəqinin ' : '') + info.header_row + '-ci sətri başlıq kimi götürülüb. Ulduzlu sahələr mütləqdir.</p>' +
    '<div class="settings-grid">' + FIELDS.map(select).join('') + '</div>' +
    '<div class="table-scroll column-preview"><table class="data"><thead><tr>' + rows[0].map((cell) => '<th>' + escapeHtml(cell) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.slice(1).map((row) => '<tr>' + row.map((cell) => '<td>' + escapeHtml(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' +
    '<div class="btn-row"><button type="button" class="el-button el-button--primary" data-run>Bu seçimlə analiz et</button><span class="small column-problem" role="alert"></span></div>';
  container.hidden = false;

  container.querySelector('[data-run]').addEventListener('click', () => {
    const mapping = {};
    container.querySelectorAll('select[data-field]').forEach((element) => { if (element.value) { mapping[element.dataset.field] = [element.value]; } });
    const missing = ['timestamp', 'consumption_kwh', 'temperature'].filter((key) => !mapping[key]);
    if (missing.length) {
      container.querySelector('.column-problem').textContent = 'Ulduzlu sahələrin hamısını seçin.';
      return;
    }
    onChoose(mapping);
  });
}
