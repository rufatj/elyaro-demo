import { renderDailyCharts, renderDetailChart } from './charts.js';
import { defaultBuildingParameters } from './model-builder.js';
import { initOverview, renderOverview } from './overview.js';
import { initAlertDemo, showAlertDemo } from './alerts-demo.js';
import { initCalendar, renderCalendar } from './calendar.js';
import { initExportDialog, setExportResult } from './export-dialog.js';
import { initAssistant } from './assistant.js';
import { initIntegrations } from './integrations.js';
import { actionCardHtml, bindActionCard } from './action-card.js';
import { renderSavings, renderVerification, initLiveDemo, showLiveDemo } from './insights.js';
import { playIntroSound } from './intro-sound.js';
import { attachSpeechHost, mainNarrator } from './narrator.js';
import { showColumnPicker, hideColumnPicker } from './column-picker.js';
import { renderSettingsPanel, applyDocumentClasses, loadSettings, onSettingsChange } from './settings.js';

const SETTINGS_STORAGE_KEY = 'theta-settings-overrides-v1';
const MAPPING_STORAGE_KEY = 'theta-column-mapping-v1';
const BUILDING_STORAGE_KEY = 'theta-building-parameters-v1';

export const state = {
  defaults: null,
  result: null,
  selectedFindingId: null,
  datasetFile: null,
  equipmentFile: null,
  buildingParameters: loadJson(BUILDING_STORAGE_KEY, defaultBuildingParameters()),
  buildingReady: false,
  pendingModel: null,
};

function loadJson(key, fallback) {
  try { const text = localStorage.getItem(key); return text ? JSON.parse(text) : fallback; } catch (error) { return fallback; }
}
function saveJson(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* yaddaş yoxdur */ } }

export function formatNumber(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) { return '—'; }
  const [integerPart, fractionPart] = Math.abs(Number(value)).toFixed(digits).split('.');
  const grouped = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return (Number(value) < 0 ? '−' : '') + grouped + (fractionPart ? ',' + fractionPart : '');
}
export function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

/* ---------------- Tablar ---------------- */
const tabButtons = document.querySelectorAll('.tab');
export function showView(viewName) {
  tabButtons.forEach((button) => button.classList.toggle('active', button.dataset.view === viewName));
  document.querySelectorAll('.view').forEach((view) => view.classList.toggle('active', view.id === 'view-' + viewName));
  if (viewName === 'charts' && state.result) { renderDailyCharts(state.result, onChartFindingClick); renderDetailForSelection(); }
  if (viewName === 'alerts' && state.result) { showAlertDemo(state.result); showLiveDemo(state.result); }
  if (viewName === 'verification') { renderVerification(state.result); }
  if (viewName === 'overview' && state.result) { renderOverview(state.result); renderSavings(state.result); }
  if (viewName === 'example') { const frame = document.getElementById('example-frame'); if (frame && !frame.getAttribute('src')) { frame.setAttribute('src', frame.dataset.src); } }
  document.querySelector('main').scrollTo({ top: 0 });
  document.dispatchEvent(new CustomEvent('elyaro:view', { detail: { view: viewName } }));
}
tabButtons.forEach((button) => button.addEventListener('click', () => { if (!button.disabled) { showView(button.dataset.view); } }));

/* ---------------- ?layout=legacy (köhnə 9 səviyyəli model) 3D iframe-ə də ötürülür ---------------- */
if (new URLSearchParams(window.location.search).get('layout') === 'legacy') {
  const legacyUrl = './twin.html?layout=legacy';
  const frame = document.getElementById('building-frame');
  if (frame) { frame.src = legacyUrl; }
  const fullscreenLink = document.querySelector('#view-building .fullscreen-link');
  if (fullscreenLink) { fullscreenLink.href = legacyUrl; }
}

/* ---------------- Parametrlər: effektlər və performans (settings.js, 3D əkizlə ortaq) ---------------- */
applyDocumentClasses(loadSettings());
onSettingsChange(applyDocumentClasses);
renderSettingsPanel(document.getElementById('app-settings'));

/* ---------------- Sol sidebar: yığ / aç ([ düyməsi), vəziyyət yadda qalır ---------------- */
const sidebarToggle = document.getElementById('sidebar-toggle');
function setSidebarCollapsed(collapsed) {
  document.documentElement.classList.toggle('sidebar-collapsed', collapsed);
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  sidebarToggle.querySelector('.el-nav-item__label').textContent = collapsed ? 'Paneli aç' : 'Paneli yığ';
  try { localStorage.setItem('elyaro-sidebar', collapsed ? 'collapsed' : 'expanded'); } catch (error) { /* yaddaş əlçatan deyil */ }
}
setSidebarCollapsed(document.documentElement.classList.contains('sidebar-collapsed'));
sidebarToggle.addEventListener('click', () => setSidebarCollapsed(!document.documentElement.classList.contains('sidebar-collapsed')));
window.addEventListener('keydown', (event) => {
  const tag = (event.target.tagName || '').toLowerCase();
  if (event.key !== '[' || event.ctrlKey || event.metaKey || event.altKey || event.target.isContentEditable || ['input', 'textarea', 'select'].includes(tag)) { return; }
  setSidebarCollapsed(!document.documentElement.classList.contains('sidebar-collapsed'));
});

/* ---------------- Mesajlar ---------------- */
function showMessage(elementId, kind, html) {
  const element = document.getElementById(elementId);
  element.className = 'message show ' + kind;
  element.innerHTML = html;
}
function hideMessage(elementId) { document.getElementById(elementId).className = 'message'; }

/* ---------------- Ayarlar forması ---------------- */
const SETTINGS_FIELDS = [
  { group: 'Tarif və qənaət', fields: [
    { key: 'tariff_azn_per_kwh', label: 'Elektrik tarifi, AZN/kVt·saat', type: 'number', step: 0.001, hint: 'Defolt: Tarif Şurası 19 saylı qərar, qeyri-əhali "digər", 12,5 qəpik' },
    ...['cooling', 'heating_central', 'heating_individual', 'ventilation', 'after_hours', 'constant_load'].map((category) => ({
      key: 'prevention_efficacy.' + category, label: 'Tədbirin effektivliyi: ' + category, type: 'number', step: 0.05, min: 0, max: 1, hint: 'İsrafın neçə hissəsinin qarşısı alınır (0–1)', categoryLabel: category,
    })),
  ] },
  { group: 'Aşkarlama həddləri', fields: [
    { key: 'robust_z_start', label: 'Başlanğıc həddi (robust z) və ya "auto"', type: 'text', hint: '"auto": hədd datadan kalibrlənir' },
    { key: 'false_period_budget_per_analysis', label: 'Yalançı dövr büdcəsi (auto üçün)', type: 'number', step: 0.01, hint: 'Bir analizdə gözlənilən yalançı dövr sayı' },
    { key: 'robust_z_extend', label: 'Genişləndirmə həddi (z)', type: 'number', step: 0.1 },
    { key: 'minimum_run_days', label: 'Minimum davamlılıq, gün', type: 'number', step: 1, min: 1 },
    { key: 'maximum_gap_days', label: 'Dövr daxilində icazəli boşluq, gün', type: 'number', step: 1, min: 0 },
    { key: 'temperature_bin_width', label: 'Temperatur aralığı, °C', type: 'number', step: 0.5, min: 0.5 },
    { key: 'minimum_bin_samples', label: 'Aralıqda minimum nümunə', type: 'number', step: 1, min: 1 },
    { key: 'comfort_band_tolerance', label: 'Rahat zona dözümü (səbəb təsnifatı)', type: 'number', step: 0.01 },
    { key: 'recurring_minimum_relative_excess', label: 'Təkrarlanan israf: min. nisbi artım', type: 'number', step: 0.01 },
    { key: 'maximum_table_rows', label: 'Cədvəldə maksimum sətir', type: 'number', step: 1, min: 1 },
  ] },
  { group: 'İş rejimi', fields: [
    { key: 'working_hours_start', label: 'İş saatı başlayır', type: 'number', step: 1, min: 0, max: 23, hint: 'Gün növü sütunu yoxdursa istifadə olunur' },
    { key: 'working_hours_end', label: 'İş saatı bitir', type: 'number', step: 1, min: 1, max: 24 },
    { key: 'weekend_days', label: 'Həftəsonu günləri (0=B.e … 6=Bazar)', type: 'list', hint: 'Vergüllə: 5,6' },
  ] },
  { group: 'Xəbərdarlıq sistemi', fields: [
    { key: 'alert_cusum_reference_z', label: 'CUSUM k (dözüm)', type: 'number', step: 0.1 },
    { key: 'alert_cusum_threshold', label: 'CUSUM h (xəbərdarlıq həddi)', type: 'number', step: 0.5 },
    { key: 'alert_response_days', label: 'Reaksiya müddəti, gün', type: 'number', step: 0.5, hint: 'Xəbərdarlıqdan problemin həllinə qədər' },
  ] },
];
const MAPPING_FIELDS = [
  ['date', 'Tarix sütunu'], ['hour', 'Saat sütunu'], ['timestamp', 'Tarix+saat (tək sütun)'],
  ['consumption_kwh', 'İstehlak, kVt·saat'], ['temperature', 'Xarici temperatur'], ['occupancy', 'İnsan sayı'],
  ['day_type', 'İş / qeyri-iş günü sütunu'], ['working_day_values', '"İş günü" dəyərləri'],
];

let settingsOverrides = loadJson(SETTINGS_STORAGE_KEY, {});
let mappingOverrides = loadJson(MAPPING_STORAGE_KEY, {});

function getSettingValue(key) {
  const defaults = state.defaults.settings;
  if (key.includes('.')) {
    const [parent, child] = key.split('.');
    return settingsOverrides[parent]?.[child] ?? defaults[parent][child];
  }
  return settingsOverrides[key] ?? defaults[key];
}
function setSettingValue(key, value) {
  if (key.includes('.')) {
    const [parent, child] = key.split('.');
    settingsOverrides[parent] = { ...(settingsOverrides[parent] || {}), [child]: value };
  } else {
    settingsOverrides[key] = value;
  }
  saveJson(SETTINGS_STORAGE_KEY, settingsOverrides);
}

function renderSettingsForm() {
  const container = document.getElementById('settings-form');
  container.innerHTML = '';
  const categories = state.defaults.categories;
  for (const group of SETTINGS_FIELDS) {
    const details = document.createElement('details');
    details.className = 'settings';
    details.open = group.group === 'Tarif və qənaət';
    details.innerHTML = '<summary></summary><div class="settings-grid"></div>';
    details.querySelector('summary').textContent = group.group;
    const grid = details.querySelector('.settings-grid');
    for (const field of group.fields) {
      const label = document.createElement('label');
      label.className = 'field';
      const title = field.categoryLabel ? 'Effektivlik: ' + (categories[field.categoryLabel]?.label || field.categoryLabel) : field.label;
      label.append(title);
      const input = document.createElement('input');
      input.type = field.type === 'number' ? 'number' : 'text';
      if (field.step !== undefined) { input.step = field.step; }
      if (field.min !== undefined) { input.min = field.min; }
      if (field.max !== undefined) { input.max = field.max; }
      const current = getSettingValue(field.key);
      input.value = Array.isArray(current) ? current.join(',') : current;
      input.dataset.key = field.key;
      input.addEventListener('change', () => {
        let value = input.value.trim();
        if (field.type === 'number') { value = Number(value); if (Number.isNaN(value)) { return; } }
        if (field.type === 'list') { value = value.split(',').map((item) => Number(item.trim())).filter((item) => !Number.isNaN(item)); }
        if (field.key === 'robust_z_start' && value !== 'auto') { value = Number(value); if (Number.isNaN(value)) { value = 'auto'; input.value = 'auto'; } }
        setSettingValue(field.key, value);
      });
      label.appendChild(input);
      if (field.hint) { const hint = document.createElement('span'); hint.className = 'hint'; hint.textContent = field.hint; label.appendChild(hint); }
      grid.appendChild(label);
    }
    container.appendChild(details);
  }
  const mappingDetails = document.createElement('details');
  mappingDetails.className = 'settings';
  mappingDetails.innerHTML = '<summary>Sütun uyğunlaşdırması (fərqli formatlı fayllar üçün)</summary><p class="muted small">Faylınızdakı sütun adını yazın (bir neçə variant vergüllə). Boş saxlanılan sahələr üçün standart adlar axtarılır. Başlıq sətri faylın ilk 40 sətrində avtomatik tapılır.</p><div class="settings-grid"></div>';
  const mappingGrid = mappingDetails.querySelector('.settings-grid');
  for (const [key, title] of MAPPING_FIELDS) {
    const label = document.createElement('label');
    label.className = 'field';
    label.append(title);
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = (state.defaults.column_mapping[key] || []).slice(0, 2).join(', ');
    input.value = (mappingOverrides[key] || []).join(', ');
    input.addEventListener('change', () => {
      const values = input.value.split(',').map((item) => item.trim()).filter(Boolean);
      if (values.length) { mappingOverrides[key] = values; } else { delete mappingOverrides[key]; }
      saveJson(MAPPING_STORAGE_KEY, mappingOverrides);
    });
    label.appendChild(input);
    mappingGrid.appendChild(label);
  }
  container.appendChild(mappingDetails);
}

document.getElementById('reset-settings-button').addEventListener('click', () => {
  settingsOverrides = {};
  mappingOverrides = {};
  saveJson(SETTINGS_STORAGE_KEY, settingsOverrides);
  saveJson(MAPPING_STORAGE_KEY, mappingOverrides);
  renderSettingsForm();
  showMessage('upload-message', 'ok', 'Ayarlar defolt dəyərlərə qaytarıldı.');
});

/* ---------------- Fayl seçimi ---------------- */
const ALLOWED_EXTENSIONS = ['.xlsx', '.xlsm', '.xls', '.csv', '.tsv', '.txt'];
const MAXIMUM_FILE_BYTES = 30 * 1024 * 1024;
function formatFileSize(bytes) {
  if (bytes < 1024) { return bytes + ' bayt'; }
  if (bytes < 1024 * 1024) { return formatNumber(bytes / 1024, 1) + ' KB'; }
  return formatNumber(bytes / 1024 / 1024, 1) + ' MB';
}
function validateFile(file) {
  const name = file.name.toLowerCase();
  if (!ALLOWED_EXTENSIONS.some((extension) => name.endsWith(extension))) {
    return '«' + file.name + '» uyğun formatda deyil. Yalnız Excel (.xlsx, .xls) və CSV faylları qəbul olunur.';
  }
  if (file.size === 0) { return '«' + file.name + '» boşdur.'; }
  if (file.size > MAXIMUM_FILE_BYTES) { return '«' + file.name + '» çox böyükdür (' + formatFileSize(file.size) + '). Maksimum 30 MB.'; }
  return null;
}
function updateAnalyzeButton() {
  const analyzeButton = document.getElementById('analyze-button');
  analyzeButton.disabled = !state.datasetFile || state.analysisRunning;
  analyzeButton.title = state.datasetFile ? 'Seçilmiş faylı analiz et' : 'Əvvəlcə saatlıq istehlak faylını seçin';
}
/* Yükləmə qutusu: "Fayl seç", sürüklə-burax (vurğulanma), seçiləndən sonra ad + ölçü + "Dəyiş/Sil", səhv formatda qırmızı xəta */
function wireDropzone(kind) {
  const drop = document.getElementById(kind + '-drop');
  const input = document.getElementById(kind + '-input');
  const errorElement = document.getElementById(kind + '-error');
  const stateKey = kind === 'dataset' ? 'datasetFile' : 'equipmentFile';
  function render() {
    const file = state[stateKey];
    drop.querySelector('.dropzone-empty').hidden = Boolean(file);
    drop.querySelector('.dropzone-file').hidden = !file;
    drop.classList.toggle('has-file', Boolean(file));
    if (file) {
      document.getElementById(kind + '-name').textContent = file.name;
      document.getElementById(kind + '-size').textContent = formatFileSize(file.size);
    }
    updateAnalyzeButton();
  }
  function accept(file) {
    const problem = validateFile(file);
    errorElement.textContent = problem || '';
    drop.classList.toggle('invalid', Boolean(problem));
    if (problem) { return; }
    state[stateKey] = file;
    if (kind === 'dataset') { hideColumnPicker(document.getElementById('column-picker')); hideMessage('upload-message'); }
    render();
  }
  drop.querySelectorAll('[data-pick]').forEach((button) => button.addEventListener('click', (event) => { event.stopPropagation(); input.click(); }));
  drop.querySelector('[data-clear]').addEventListener('click', (event) => {
    event.stopPropagation();
    state[stateKey] = null;
    if (kind === 'dataset') { hideColumnPicker(document.getElementById('column-picker')); hideMessage('upload-message'); }
    input.value = '';
    errorElement.textContent = '';
    drop.classList.remove('invalid');
    render();
  });
  drop.addEventListener('click', () => { if (!state[stateKey]) { input.click(); } });
  input.addEventListener('change', () => { if (input.files[0]) { accept(input.files[0]); } input.value = ''; });
  ['dragenter', 'dragover'].forEach((name) => drop.addEventListener(name, (event) => { event.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'dragend', 'drop'].forEach((name) => drop.addEventListener(name, (event) => { event.preventDefault(); if (name !== 'dragleave' || !drop.contains(event.relatedTarget)) { drop.classList.remove('drag'); } }));
  drop.addEventListener('drop', (event) => { const file = event.dataTransfer.files[0]; if (file) { accept(file); } });
  render();
}
wireDropzone('dataset');
wireDropzone('equipment');

/* ---------------- Giriş səhifəsi (W1-6): inteqrasiya, digər fayllar, əl ilə daxil etmə ---------------- */
document.getElementById('integration-file').addEventListener('click', () => {
  const drop = document.getElementById('dataset-drop');
  drop.scrollIntoView({ behavior: 'smooth', block: 'center' });
  drop.classList.add('drag');
  setTimeout(() => drop.classList.remove('drag'), 900);
  if (!state.datasetFile) { document.getElementById('dataset-input').click(); }
});
const otherFiles = [];
function renderOtherFiles() {
  document.getElementById('other-list').innerHTML = otherFiles.map((file, index) =>
    '<li><span>' + escapeHtml(file.name) + ' · ' + formatFileSize(file.size) + '</span><button type="button" class="btn small" data-remove-other="' + index + '" aria-label="Sil">Sil</button></li>').join('');
}
document.getElementById('other-pick').addEventListener('click', (event) => { event.stopPropagation(); document.getElementById('other-input').click(); });
document.getElementById('other-drop').addEventListener('click', () => document.getElementById('other-input').click());
document.getElementById('other-input').addEventListener('change', (event) => { otherFiles.push(...event.target.files); event.target.value = ''; renderOtherFiles(); });
['dragenter', 'dragover'].forEach((name) => document.getElementById('other-drop').addEventListener(name, (event) => { event.preventDefault(); event.currentTarget.classList.add('drag'); }));
['dragleave', 'drop'].forEach((name) => document.getElementById('other-drop').addEventListener(name, (event) => { event.preventDefault(); event.currentTarget.classList.remove('drag'); }));
document.getElementById('other-drop').addEventListener('drop', (event) => { otherFiles.push(...event.dataTransfer.files); renderOtherFiles(); });
document.getElementById('other-list').addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove-other]');
  if (button) { otherFiles.splice(Number(button.dataset.removeOther), 1); renderOtherFiles(); }
});

/* Əl ilə daxil edilən data: kontrakt schemas/manual_inputs.schema.json; brauzerdə "elyaro-manual-inputs" */
const MANUAL_STORAGE_KEY = 'elyaro-manual-inputs';
const MANUAL_CATEGORY_LABELS = Object.fromEntries([...document.querySelectorAll('#manual-form select[name="category"] option')].map((option) => [option.value, option.textContent]));
function loadManualInputs() { try { return JSON.parse(localStorage.getItem(MANUAL_STORAGE_KEY)) || []; } catch (error) { return []; } }
function saveManualInputs(items) { try { localStorage.setItem(MANUAL_STORAGE_KEY, JSON.stringify(items)); } catch (error) { /* yaddaş əlçatan deyil */ } }
function manualInputText(item) {
  return escapeHtml(item.name) + ' · ' + escapeHtml(MANUAL_CATEGORY_LABELS[item.category] || item.category) + (item.floor ? ' · Mərtəbə ' + item.floor : '') +
    ' · ' + formatNumber(item.rated_kw, 1) + ' kW × ' + formatNumber(item.hours_per_day, 1) + ' saat';
}
function renderManualInputs() {
  const items = loadManualInputs();
  document.getElementById('manual-list').innerHTML = items.map((item, index) =>
    '<li><span>' + manualInputText(item) + '</span><button type="button" class="btn small" data-remove-manual="' + index + '">Sil</button></li>').join('');
  const extra = document.getElementById('extra-data');
  if (items.length && !extra.dataset.autoOpened) { extra.open = true; extra.dataset.autoOpened = '1'; }
}
document.getElementById('manual-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const errorElement = document.getElementById('manual-error');
  const data = new FormData(form);
  const name = String(data.get('name') || '').trim();
  const ratedKw = Number(data.get('rated_kw'));
  const hours = Number(data.get('hours_per_day'));
  const floorText = String(data.get('floor') || '').trim();
  const problems = [];
  if (!name) { problems.push('adı yazın'); }
  if (data.get('rated_kw') === '' || !(ratedKw >= 0 && ratedKw <= 10000)) { problems.push('gücü 0–10 000 kW aralığında yazın'); }
  if (data.get('hours_per_day') === '' || !(hours >= 0 && hours <= 24)) { problems.push('gündəlik saatı 0–24 aralığında yazın'); }
  if (floorText && !(Number.isInteger(Number(floorText)) && Number(floorText) >= 1 && Number(floorText) <= 40)) { problems.push('mərtəbə 1–40 olmalıdır'); }
  if (loadManualInputs().length >= 50) { problems.push('ən çox 50 qeyd əlavə etmək olar'); }
  errorElement.textContent = problems.length ? 'Zəhmət olmasa ' + problems.join(', ') + '.' : '';
  if (problems.length) { return; }
  const item = { name, category: String(data.get('category')), floor: floorText ? Number(floorText) : null, rated_kw: ratedKw, hours_per_day: hours };
  const note = String(data.get('note') || '').trim();
  if (note) { item.note = note; }
  saveManualInputs([...loadManualInputs(), item]);
  form.reset();
  renderManualInputs();
});
document.getElementById('manual-list').addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove-manual]');
  if (!button) { return; }
  const items = loadManualInputs();
  items.splice(Number(button.dataset.removeManual), 1);
  saveManualInputs(items);
  renderManualInputs();
});
renderManualInputs();

/* İrəliləmə göstəricisi: server bir sorğuda işləyir, ona görə mərhələlər keçən vaxta görə göstərilir (bitənə qədər 95%-dən çox olmur) */
const EXPECTED_ANALYSIS_SECONDS = 25;
const STEP_STARTS = [0, 0.1, 0.4, 0.9];
let progressTimer = null;
function startProgress(label) {
  const panel = document.getElementById('analysis-progress');
  panel.hidden = false;
  panel.classList.remove('done', 'failed');
  document.getElementById('progress-label').textContent = label;
  const started = performance.now();
  const steps = [...document.querySelectorAll('#progress-steps li')];
  function tick() {
    const elapsed = (performance.now() - started) / 1000;
    const fraction = Math.min(0.95, 1 - Math.exp(-elapsed / (EXPECTED_ANALYSIS_SECONDS * 0.6)));
    document.getElementById('progress-fill').style.width = (fraction * 100).toFixed(1) + '%';
    document.getElementById('progress-time').textContent = Math.round(elapsed) + ' san';
    steps.forEach((step, index) => {
      const next = STEP_STARTS[index + 1] ?? 2;
      step.className = fraction >= next ? 'done' : fraction >= STEP_STARTS[index] ? 'active' : '';
    });
  }
  tick();
  progressTimer = setInterval(tick, 250);
}
function finishProgress(success) {
  clearInterval(progressTimer);
  const panel = document.getElementById('analysis-progress');
  if (success) {
    document.getElementById('progress-fill').style.width = '100%';
    document.querySelectorAll('#progress-steps li').forEach((step) => { step.className = 'done'; });
    panel.classList.add('done');
    setTimeout(() => { panel.hidden = true; }, 1200);
  } else {
    panel.classList.add('failed');
    panel.hidden = true;
  }
}

async function runRequest(url, formData, label) {
  const sampleButton = document.getElementById('sample-button');
  state.analysisRunning = true;
  updateAnalyzeButton();
  sampleButton.disabled = true;
  hideMessage('upload-message');
  hideColumnPicker(document.getElementById('column-picker'));
  startProgress(label + ' analiz olunur…');
  let status = 0;
  try {
    const response = await fetch(url, { method: 'POST', body: formData });
    status = response.status;
    const payload = await response.json().catch(() => ({ detail: 'Serverdən oxuna bilən cavab gəlmədi' }));
    if (!response.ok) { throw new Error(payload.detail || ('Xəta ' + response.status)); }
    finishProgress(true);
    onAnalysisLoaded(payload);
    showMessage('upload-message', 'ok', 'Analiz tamamlandı: ' + payload.findings.length + ' israf dövrü. "Ümumi baxış" bölməsinə keçildi.');
  } catch (error) {
    finishProgress(false);
    showMessage('upload-message', 'error', '<b>Analiz alınmadı.</b> ' + escapeHtml(error.message));
    if (url === '/api/analyze' && status === 422 && !error.message.startsWith('Avadanlıq')) {
      showColumnPicker(document.getElementById('column-picker'), state.datasetFile, analyzeSelectedFile);
    }
  } finally {
    state.analysisRunning = false;
    updateAnalyzeButton();
    sampleButton.disabled = sampleButton.dataset.unavailable === 'true';
  }
}

function analyzeSelectedFile(chosenColumns) {
  if (!state.datasetFile || state.analysisRunning) { return; }
  const formData = new FormData();
  formData.append('dataset', state.datasetFile);
  if (state.equipmentFile) { formData.append('equipment', state.equipmentFile); }
  formData.append('settings', JSON.stringify(settingsOverrides));
  formData.append('column_mapping', JSON.stringify({ ...mappingOverrides, ...(chosenColumns || {}) }));
  formData.append('manual_inputs', JSON.stringify(loadManualInputs()));
  runRequest('/api/analyze', formData, state.datasetFile.name);
}
document.getElementById('analyze-button').addEventListener('click', () => analyzeSelectedFile());
document.getElementById('sample-button').addEventListener('click', () => {
  const formData = new FormData();
  formData.append('settings', JSON.stringify(settingsOverrides));
  formData.append('manual_inputs', JSON.stringify(loadManualInputs()));
  runRequest('/api/sample', formData, 'Demo BMS (sintetik bina, simulyasiya)');
});

/* ---------------- Nəticələr ---------------- */
function confidenceBadge(level) {
  const css = { 'yüksək': 'high', 'orta': 'medium', 'aşağı': 'low' }[level] || 'low';
  return '<span class="badge ' + css + '"><span>' + escapeHtml(level) + '</span></span>';
}

function onAnalysisLoaded(payload) {
  state.result = payload;
  state.selectedFindingId = payload.findings[0]?.identifier || null;
  tabButtons.forEach((button) => { button.disabled = false; });
  const summary = payload.summary;
  document.getElementById('status-pill').textContent = (payload.dataset_name || 'dataset') + ' · ' + summary.period_start.slice(0, 10) + ' – ' + summary.period_end.slice(0, 10) + ' · ' + payload.findings.length + ' tapıntı';
  renderResults(payload);
  sendModelToBuilding();
  document.getElementById('intro-replay').disabled = false;
  /* W1-10: qısa giriş sessiyada bir dəfə avtomatik (analiz düyməsinə klik = səs üçün istifadəçi jesti) */
  if (!sessionStorage.getItem(INTRO_SEEN_KEY) && payload.findings.length) { startIntro(); } else { showView('overview'); }
}

function renderResults(payload) {
  try { renderCalendar(payload); } catch (error) { console.warn('Təqvim qurulmadı', error); }
  const summary = payload.summary;
  const tariff = summary.tariff_azn_per_kwh;
  document.getElementById('results-lead').textContent =
    summary.period_start.slice(0, 10) + ' – ' + summary.period_end.slice(0, 10) + ' dövründə ' + formatNumber(summary.hours) + ' saat təhlil edildi. ' +
    'Tarif: ' + tariff + ' AZN/kVt·saat. Səbəblər qaydalara əsaslanan məntiqi təxmindir (sayğac datası avadanlığı birbaşa ölçmür).';
  const kpis = [
    ['Ümumi istehlak', formatNumber(summary.total_consumption_kwh) + ' kVt·saat', formatNumber(summary.total_cost_azn) + ' AZN'],
    ['Aşkarlanan artıq istehlak', formatNumber(summary.total_excess_kwh) + ' kVt·saat', (summary.excess_share_of_consumption * 100).toFixed(1) + '% · ' + formatNumber(summary.total_excess_azn) + ' AZN'],
    ['Qənaət: baza ssenarisi', formatNumber(summary.annual_saving_kwh) + ' kVt·saat', formatNumber(summary.annual_saving_azn) + ' AZN · ' + formatNumber(summary.annual_saving_co2_tonnes, 1) + ' t CO₂ (ssenari, fərziyyələrlə)'],
    ['Xəbərdarlıq sistemi ilə qarşısı alınan', formatNumber(summary.alert_preventable_kwh) + ' kVt·saat', (summary.alert_preventable_share * 100).toFixed(1) + '% · ' + formatNumber(summary.alert_preventable_azn) + ' AZN · keçmiş dövr üzrə'],
  ];
  document.getElementById('kpis').innerHTML = kpis.map(([label, value, sub]) =>
    '<div class="kpi"><div class="kpi-label">' + escapeHtml(label) + '</div><div class="kpi-value">' + escapeHtml(value) + '</div><div class="kpi-sub">' + escapeHtml(sub) + '</div></div>').join('');

  const downloads = [['findings.xlsx', 'Excel (tapşırıq formatı + izah)'], ['findings.csv', 'CSV (tapşırıq formatı)'], ['tapintilar_dovr_uzre.csv', 'Dövr üzrə izah (CSV)'], ['tapintilar_saatliq.csv', 'Saatlıq tapıntılar (CSV)'], ['findings_detailed.csv', 'Texniki CSV'], ['hourly_baseline.csv', 'Saatlıq baza xətti']];
  document.getElementById('download-buttons').innerHTML = downloads.map(([file, label]) =>
    '<a class="btn small" href="/api/results/' + payload.result_id + '/' + file + '" download>' + escapeHtml(label) + '</a>').join('') +
    '<button type="button" class="el-button el-button--primary el-export-open" data-open-export>İxrac et (saatlıq / günlük / həftəlik)</button>';
  setExportResult(payload.result_id);

  renderFindingsTable(payload);

  const diagnostics = payload.diagnostics;
  const zones = payload.temperature_zones;
  const settings = payload.settings;
  document.getElementById('method-card').innerHTML = [
    '<p><b>Normal istehlak:</b> eyni gün növü + saat + ' + settings.temperature_bin_width + ' °C temperatur aralığında anomaliyasız saatların medianı. Tapılan dövrlər çıxarılıb baza xətti yenidən qurulur (' + diagnostics.iterations + ' iterasiya).</p>',
    '<p><b>Aşkarlama həddi:</b> robust z &gt; ' + diagnostics.start_threshold + ' — qarışdırılmış təmiz günlərdə yalançı dövr sayı ≤ ' + settings.false_period_budget_per_analysis + ' olan ən kiçik hədd. Ən azı ' + settings.minimum_run_days + ' gün davamlılıq; tək günlük sıçrayışlar atılır.</p>',
    '<p><b>Temperatur zonaları (datadan):</b> rahat zona ' + zones.comfort_low + '–' + zones.comfort_high + ' °C; aşağısı isitmə, yuxarısı soyutma.</p>',
    '<p><b>Qeyri-iş günləri:</b> iş günlərinin eyni (az insanlı) saatları ilə ±1 °C temperaturda müqayisə, fərq 24 saata ekstrapolyasiya; 95% bootstrap etibar aralığı.</p>',
    '<p><b>Çarpaz yoxlama:</b> hər tapıntı üçün ikinci, regresiya baza xətti ilə kVt·saat yenidən hesablanır; uyğunluq əminlik balına daxildir.</p>',
  ].join('');
  const quality = payload.quality;
  document.getElementById('quality-card').innerHTML = [
    '<p>Sətirlər: ' + formatNumber(quality.used_rows) + ' / ' + formatNumber(quality.source_rows) + ' · başlıq sətri: ' + (quality.header_row_index + 1) + '</p>',
    '<p>Dublikat saat: ' + quality.duplicate_timestamps + ' · itən saat: ' + quality.missing_hours + ' · istehlak ≤ 0: ' + quality.non_positive_consumption + ' · interpolyasiya edilmiş temperatur: ' + quality.interpolated_temperature + '</p>',
    '<p>Gün növü mənbəyi: ' + escapeHtml(quality.day_type_source) + '</p>',
    '<p>Uyğunlaşdırılan sütunlar: ' + Object.entries(quality.matched_columns).map(([key, value]) => escapeHtml(key) + ' ← «' + escapeHtml(value) + '»').join('; ') + '</p>',
    '<p>Ümumi istehlak: ' + formatNumber(quality.total_consumption_kwh, 2) + ' kVt·saat' + (payload.equipment.length ? ' · avadanlıq faylının cəmi: ' + formatNumber(payload.equipment.reduce((sum, item) => sum + item.annual_kwh, 0), 2) : '') + '</p>',
    quality.warnings.length ? '<p style="color:var(--status-warning)">⚠ ' + quality.warnings.map(escapeHtml).join('<br>⚠ ') + '</p>' : '<p>Xəbərdarlıq yoxdur.</p>',
  ].join('');
}

function renderFindingsTable(payload) {
  const table = document.getElementById('findings-table');
  const replay = Object.fromEntries(payload.alert_replay.map((item) => [item.finding_identifier, item]));
  const header = '<thead><tr><th>№</th><th>Başlanğıc</th><th>Son</th><th>Günün hissəsi</th><th style="text-align:right">Artıq, kVt·saat (±95%)</th><th>Ehtimal olunan səbəb <span class="hypothesis-badge">fərziyyə — yerində yoxlanılmalı</span></th><th>Avadanlıq</th><th>Əminlik</th><th style="text-align:right">Qənaət (baza)</th></tr></thead>';
  const rows = payload.findings.map((finding, index) => {
    const selected = finding.identifier === state.selectedFindingId;
    const main = '<tr class="finding-row' + (selected ? ' selected' : '') + '" data-id="' + finding.identifier + '">' +
      '<td>' + (index + 1) + '</td><td>' + finding.start_date + '</td><td>' + finding.end_date + '</td><td>' + escapeHtml(finding.day_part) + '</td>' +
      '<td class="num"><b>' + formatNumber(finding.excess_kwh) + '</b><br><span class="muted">± ' + formatNumber(finding.uncertainty_kwh_95) + '</span></td><td>' + escapeHtml(finding.category_label) + '</td>' +
      '<td>' + escapeHtml(finding.equipment_group || '—') + '</td><td>' + confidenceBadge(finding.confidence_level) + '</td>' +
      '<td class="num">' + formatNumber(finding.annual_saving_kwh) + ' kVt·saat<br><span class="muted">' + formatNumber(finding.annual_saving_azn) + ' AZN</span></td></tr>';
    if (!selected) { return main; }
    const alert = replay[finding.identifier];
    const alertText = alert && alert.first_alert
      ? 'İlk siqnal ' + alert.first_alert + ' (dövr başlayandan ' + alert.delay_hours + ' saat sonra); 1 gün ərzində reaksiya ilə ' + formatNumber(alert.preventable_kwh) + ' kVt·saat (' + (alert.prevented_share * 100).toFixed(0) + '% — tədbir effektivliyi daxil) qarşısı alınardı'
      : 'Bu tapıntı üçün xəbərdarlıq yaranmadı';
    const detail = '<tr class="detail-row"><td colspan="9">' + actionCardHtml(finding, payload.summary) +
      '<details class="small" style="margin-top:10px"><summary>Texniki hesab (metod, həcm, əminlik)</summary><div class="detail-grid">' +
      '<div><b>Tam sübut mətni</b>' + escapeHtml(finding.evidence) + '</div>' +
      '<div><b>Təsnifat məntiqi</b>' + escapeHtml(finding.classification_reasons.join('; ')) + '</div>' +
      '<div><b>Saatlar və həcm</b>' + escapeHtml(finding.hours_text) + ' · ' + finding.day_count + ' gün · ' + formatNumber(finding.hour_count) + ' saat · orta artıq güc ' + formatNumber(finding.mean_excess_power_kw, 1) + ' kVt · faktiki ' + formatNumber(finding.actual_kwh) + ' / normal ' + formatNumber(finding.baseline_kwh) + ' kVt·saat (+' + (finding.relative_excess * 100).toFixed(0) + '%)</div>' +
      '<div><b>Avadanlıq yoxlaması</b>' + escapeHtml(finding.equipment_check) + '</div>' +
      '<div><b>Qənaət hesabı</b>Effektivlik fərziyyəsi ' + Math.round(finding.prevention_efficacy * 100) + '%. Baza ssenarisi ' + formatNumber(finding.annual_saving_kwh) + ' kVt·saat; hər il tam təkrarlansa ' + formatNumber(finding.optimistic_saving_kwh) + ' kVt·saat.</div>' +
      '<div><b>Xəbərdarlıq sistemi (replay)</b>' + escapeHtml(alertText) + '<br><span class="muted">Əminlik balı ' + finding.confidence_score + (finding.method_agreement_ratio ? ' · iki metodun nisbəti ' + finding.method_agreement_ratio : '') + '</span></div>' +
      '</div></details><div class="btn-row" style="margin-top:10px"><button class="btn small" data-action="chart" data-id="' + finding.identifier + '">Qrafikdə göstər</button><button class="btn small" data-action="building" data-id="' + finding.identifier + '">3D binada göstər</button></div></td></tr>';
    return main + detail;
  }).join('');
  table.innerHTML = header + '<tbody>' + rows + '</tbody>';
  const opened = payload.findings.find((finding) => finding.identifier === state.selectedFindingId);
  if (opened) { bindActionCard(table, payload.result_id, opened); }
  table.querySelectorAll('tr.finding-row').forEach((row) => row.addEventListener('click', () => {
    state.selectedFindingId = state.selectedFindingId === row.dataset.id ? null : row.dataset.id;
    renderFindingsTable(payload);
  }));
  table.querySelectorAll('button[data-action]').forEach((button) => button.addEventListener('click', (event) => {
    event.stopPropagation();
    state.selectedFindingId = button.dataset.id;
    if (button.dataset.action === 'chart') { showView('charts'); }
    if (button.dataset.action === 'building') { showView('building'); focusFindingInBuilding(button.dataset.id); }
  }));
}

/* ---------------- Qrafiklər ---------------- */
function onChartFindingClick(findingId) { state.selectedFindingId = findingId; renderDetailForSelection(); }
function renderDetailForSelection() {
  const result = state.result;
  const chips = document.getElementById('finding-chips');
  chips.innerHTML = result.findings.map((finding) => '<button class="btn small' + (finding.identifier === state.selectedFindingId ? ' on' : '') + '" data-id="' + finding.identifier + '">' + finding.identifier + ' · ' + finding.start_date.slice(5) + '–' + finding.end_date.slice(5) + ' · ' + escapeHtml(finding.day_part) + '</button>').join('');
  chips.querySelectorAll('button').forEach((button) => button.addEventListener('click', () => { state.selectedFindingId = button.dataset.id; renderDetailForSelection(); }));
  const finding = result.findings.find((item) => item.identifier === state.selectedFindingId) || result.findings[0];
  if (!finding) { return; }
  renderDetailChart(result, finding);
}

/* ---------------- 3D bina ---------------- */
const buildingFrame = document.getElementById('building-frame');
/* 3D əkizin girişi və təqdimatı mətni bura göndərir, səsi ana səhifə oxuyur (istifadəçi klikləri burada olur) */
attachSpeechHost(buildingFrame);
/* 3D əkizə analiz nəticəsi göndərilir: bina avtomatik qurulur (hər anomaliya növü → uyğun zona) */
function sendModelToBuilding() {
  if (!state.result) { return; }
  const message = { type: 'theta-analysis', result: state.result, categories: state.defaults.categories, parameters: state.buildingParameters, rebuild: true };
  if (state.buildingReady) { buildingFrame.contentWindow.postMessage(message, '*'); } else { state.pendingModel = message; }
}
function focusFindingInBuilding(findingId) {
  const send = () => buildingFrame.contentWindow.postMessage({ type: 'theta-focus-finding', findingId }, '*');
  if (state.buildingReady) { setTimeout(send, 150); }
}
window.addEventListener('message', (event) => {
  if (event.source !== buildingFrame.contentWindow) { return; }
  const data = event.data || {};
  if (data.type === 'theta-building-ready') {
    state.buildingReady = true;
    if (state.pendingModel) { buildingFrame.contentWindow.postMessage(state.pendingModel, '*'); state.pendingModel = null; }
    if (state.pendingIntro) { state.pendingIntro = false; buildingFrame.contentWindow.postMessage({ type: 'theta-intro-start' }, '*'); }
  }
  if (data.type === 'theta-intro-event') { onIntroEvent(data); }
  if (data.type === 'theta-room-selected' && data.findingIds?.length) {
    state.selectedFindingId = data.findingIds[0];
    if (state.result) { renderFindingsTable(state.result); }
  }
});

/* ---------------- W1-10: qısa giriş (3D əkizdə oynayır, səs burada) ---------------- */
const INTRO_SEEN_KEY = 'elyaro-intro-seen';
function startIntro() {
  if (!state.result) { return; }
  showView('building');
  state.introRunning = true;
  if (state.buildingReady) { buildingFrame.contentWindow.postMessage({ type: 'theta-intro-start' }, '*'); } else { state.pendingIntro = true; }
}
function onIntroEvent(data) {
  if (data.event === 'start') { try { sessionStorage.setItem(INTRO_SEEN_KEY, '1'); } catch (error) { /* keç */ } playIntroSound('start'); }
  if (data.event === 'step' && data.kind === 'finding') { playIntroSound('finding'); }
  if (data.event === 'end') { state.introRunning = false; if (data.reason === 'done') { playIntroSound('end'); } }
  if (data.event === 'unavailable') { state.introRunning = false; showView('overview'); }
}
document.getElementById('intro-replay').addEventListener('click', startIntro);
/* Giriş zamanı başqa bölməyə keçilərsə giriş dayanır (3D gizlidirsə animasiya da dayanır) */
document.addEventListener('elyaro:view', (event) => {
  /* Başqa bölməyə keçəndə səsli izah dərhal susur (arxa planda danışmasın) */
  if (event.detail.view !== 'building') { mainNarrator().cancel(); }
  if (state.introRunning && event.detail.view !== 'building') {
    state.introRunning = false; state.pendingIntro = false;
    if (state.buildingReady) { buildingFrame.contentWindow.postMessage({ type: 'theta-intro-stop' }, '*'); }
  }
});

/* ---------------- Başlanğıc ---------------- */
async function boot() {
  try {
    const response = await fetch('/api/defaults');
    state.defaults = await response.json();
  } catch (error) {
    showMessage('upload-message', 'error', 'Server ilə əlaqə yoxdur. Tətbiqi <code>python run.py</code> ilə işə salın.');
    return;
  }
  renderSettingsForm();
  initOverview((findingId) => { showView('building'); focusFindingInBuilding(findingId); });
  if (!state.defaults.sample_available) {
    /* Nümunə data serverdə yoxdursa (təşkilatçı datası repoya qoyulmur), seçim gizlənmir — səbəbi göstərilir */
    const sampleButton = document.getElementById('sample-button');
    sampleButton.disabled = true;
    sampleButton.dataset.unavailable = 'true';
    sampleButton.querySelector(':scope > span').textContent = 'Bu serverdə nümunə data yoxdur — faylı soldan yükləyin';
  }
  initAlertDemo();
  initCalendar();
  initExportDialog();
  initAssistant({ getState: () => state });
  initIntegrations(() => state.result);
  initLiveDemo();
  hideMessage('upload-message');
}
boot();
