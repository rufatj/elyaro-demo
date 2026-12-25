/* Qənaətin üç kateqoriyası, dəqiqlik və ikinci model yoxlaması, "yeni ölçü gəldi" canlı demosu. */
import { notificationsEnabled, refreshIntegrations } from './integrations.js';
import { mainNarrator } from './narrator.js';
import { alertSpeech } from './twin/speech-text.js';

const byId = (id) => document.getElementById(id);
function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}
function formatNumber(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) { return '—'; }
  const [integerPart, fractionPart] = Math.abs(Number(value)).toFixed(digits).split('.');
  const grouped = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return (Number(value) < 0 ? '−' : '') + grouped + (fractionPart ? ',' + fractionPart : '');
}
async function request(url, body) {
  const response = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) { throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Sorğu alınmadı'); }
  return payload;
}
const MONTHS = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'İyn', 'İyl', 'Avq', 'Sen', 'Okt', 'Noy', 'Dek'];

/* ---------------- 1. Qənaət: üç ayrı rəqəm ---------------- */
export function renderSavings(payload) {
  const host = byId('overview-savings');
  const savings = payload.summary.savings;
  if (!host || !savings) { return; }
  const basis = payload.summary.saving_basis === 'il' ? 'ildə' : 'data dövrü üzrə';
  const column = (mark, markText, title, values, note) => '<div class="el-save__item"><span class="el-mark el-mark--' + mark + '">' + markText + '</span><h4>' + title + '</h4>' +
    '<p class="el-save__value"><b>' + formatNumber(values.kwh) + '</b> kVt·saat</p><p>' + formatNumber(values.azn) + ' AZN · ' + formatNumber(values.co2_t, 1) + ' t CO₂</p><p class="el-save__note">' + note + '</p></div>';
  const measures = savings.extra_measures.map((row) => '<tr><td>' + escapeHtml(row.measure) + '</td><td>' + escapeHtml(row.group) + '</td><td class="num">' + formatNumber(row.saving_kwh) + '</td><td>' + escapeHtml(row.source) + '</td></tr>').join('');
  const shutdown = payload.summary.shutdown;
  const months = shutdown?.available ? '<h4>Dinamik söndürmə: aya görə tövsiyə (iş gününün sonundan neçə dəqiqə əvvəl, median)</h4><div class="el-save__months">' +
    shutdown.months.map((entry) => '<span><b>' + entry.minutes + '′</b>' + MONTHS[entry.month - 1] + '<small>' + formatNumber(entry.temperature_c) + ' °C</small></span>').join('') + '</div>' : '';
  host.hidden = false;
  host.innerHTML = '<h3 class="el-card__title">Qənaət: üç ayrı rəqəm, heç biri iki dəfə sayılmır</h3><div class="el-save__grid">' +
    column('measured', 'Ölçülüb', '1. Aşkarlanmış artıq istehlak', savings.detected, 'Keçmişdə normadan artıq sərf olunan. Bu, hələ qənaət deyil.') +
    column('simulated', 'Ssenari', '2. Baza ssenarisi (' + basis + ')', savings.base, 'Real əldə edilə bilən: tədbirin effektivliyi, xəbərdarlıq gecikməsi və təkrarlanma ehtimalı (' + formatNumber(savings.recurrence * 100) + '%) nəzərə alınıb.') +
    column('simulated', 'Ssenari', '3. Yekun potensial (' + basis + ')', savings.total_potential,
      savings.equipment_available ? '2-ci rəqəm + normal istehlaka təsir edən əlavə tədbirlər (' + formatNumber(savings.extra.kwh) + ' kVt·saat).' : 'Əlavə tədbirlərin bir hissəsi üçün avadanlıq faylı lazımdır.') +
    '</div><details class="el-save__details"><summary>Hesab və fərziyyələr</summary>' +
    (measures ? '<div class="table-scroll"><table class="data"><thead><tr><th>Əlavə tədbir</th><th>Hansı yükə təsir edir</th><th style="text-align:right">kVt·saat</th><th>Mənbə</th></tr></thead><tbody>' + measures + '</tbody></table></div>' : '') +
    '<p class="el-save__note">Əlavə tədbirlər artıq istehlak çıxıldıqdan sonrakı yükə və ayrı avadanlıq qruplarına tətbiq olunur, ona görə 2-ci rəqəmlə üst-üstə düşmür. Müqayisə üçün: bütün israf hər il tam təkrarlansa (optimistik), qənaət ' +
    formatNumber(savings.optimistic.kwh) + ' kVt·saat (' + formatNumber(savings.optimistic.azn) + ' AZN) olardı.</p>' + months + '</details>';
}

/* ---------------- 2. Dəqiqlik və ikinci model ---------------- */
let pollTimer = null;
let shownResultId = null;

export async function renderVerification(payload) {
  const host = byId('verification-body');
  if (!host) { return; }
  if (!payload) { host.innerHTML = '<div class="card"><p>Əvvəlcə <b>Data</b> bölməsində fayl yükləyin və ya Demo BMS-i seçin.</p></div>'; return; }
  shownResultId = payload.result_id;
  clearTimeout(pollTimer);
  const summary = payload.summary;
  let synthetic = null;
  try { synthetic = await request('/api/evaluation'); } catch (error) { /* fayl yoxdursa sütun boş qalır */ }
  const delays = payload.alert_replay.map((item) => item.delay_hours).filter((hours) => hours >= 0).sort((first, second) => first - second);
  const median = delays.length ? (delays[Math.floor((delays.length - 1) / 2)] + delays[Math.ceil((delays.length - 1) / 2)]) / 2 : null;
  const statistics = payload.alert_statistics;
  const wape = summary.model_quality?.clean_hours?.wape_pct;
  const metric = (name, meaning, here, test) => '<tr><th scope="row">' + name + '</th><td>' + meaning + '</td><td>' + here + '</td><td>' + test + '</td></tr>';
  const syntheticCell = (text) => (synthetic ? text : '—');
  host.innerHTML = '<div class="card"><h3>Əsas nəticə hansıdır?</h3>' +
    '<p><b>Əsas nəticə komanda tətbiqinin hesablamasıdır.</b> Bütün səhifələr, 3D model, təqvim və ixrac faylları ondan oxuyur və eyni rəqəmi göstərir. Səbəb: normal istehlak şəffaf qayda ilə hesablanır (eyni gün növü, saat və temperaturdakı israfsız günlərin medianı), hər kVt·saatı saatına qədər yoxlamaq olur, canlı monitor da eyni normaldan istifadə edir.</p>' +
    '<p>İkinci model fərqli riyaziyyatla (temperatur və saat üzrə regressiya) <b>yoxlama</b> aparır. İki metodun rəqəmləri bir qədər fərqlənməsi normaldır; vacib olan eyni dövrləri görmələridir.</p>' +
    '<div id="second-model"></div></div>' +
    '<div class="card" style="margin-top:16px"><h3>Dəqiqlik göstəriciləri — ayrı-ayrılıqda</h3><div class="table-scroll"><table class="data el-metrics"><thead><tr><th>Göstərici</th><th>Nəyi göstərir?</th><th>Bu binada</th><th>Gizli süni testdə</th></tr></thead><tbody>' +
    metric('Recall', 'Mövcud anomaliyaların neçə faizi tapılıb', 'Hesablanmır: real cavab məlum deyil', syntheticCell('<b>' + formatNumber(synthetic?.recall_pct, 1) + '%</b> (' + synthetic?.found_periods + ' / ' + synthetic?.true_periods + ' dövr)')) +
    metric('Precision', 'Tapılanların nə qədəri doğrudur', 'Hesablanmır: yerində yoxlama lazımdır', syntheticCell('<b>' + formatNumber(synthetic?.precision_rows_pct, 1) + '%</b> sətir; <b>' + formatNumber(synthetic?.precision_kwh_pct, 1) + '%</b> kVt·saat')) +
    metric('WAPE', 'Normal istehlak proqnozunun nisbi xətası', wape != null ? '<b>' + formatNumber(wape, 1) + '%</b> (israfsız saatlar, görünməmiş həftələr)' : '—', syntheticCell('<b>' + formatNumber(synthetic?.wape_pct, 1) + '%</b> (median)')) +
    metric('Aşkarlama gecikməsi', 'Anomaliya başlayandan ilk xəbərdarlığa qədər', median != null ? '<b>' + formatNumber(median) + ' saat</b> (median, tarixi təkrar)' : '—', syntheticCell('<b>' + formatNumber(synthetic?.detection_delay_median_h) + ' saat</b> (90% hallarda ≤ ' + formatNumber(synthetic?.detection_delay_p90_h) + ')')) +
    metric('Yalançı xəbərdarlıq', 'Səbəbsiz siqnalın tezliyi', '<b>' + statistics.days_with_false_alarm + '</b> gün / ' + statistics.clean_days + ' israfsız gün', syntheticCell('100 gündə <b>' + formatNumber(synthetic?.false_alarm_days_per_100, 1) + '</b>')) +
    '</tbody></table></div>' +
    (synthetic ? '<p class="muted small">' + escapeHtml(synthetic.label) + '. ' + synthetic.notes.map(escapeHtml).join(' ') + '</p>' : '') +
    '<p class="muted small">Yeni bina ilə canlı test: <b>Data</b> bölməsində başqa fayl yükləyin — bütün göstəricilər həmin fayl üçün yenidən hesablanır.</p></div>';
  refreshSecondModel(payload);
}

async function refreshSecondModel(payload) {
  const box = byId('second-model');
  if (!box || payload.result_id !== shownResultId) { return; }
  let state;
  try { state = await request('/api/results/' + payload.result_id + '/second-model'); } catch (error) { box.innerHTML = '<p class="muted">' + escapeHtml(error.message) + '</p>'; return; }
  const summary = payload.summary;
  if (state.status !== 'done') {
    box.innerHTML = (state.status === 'running' ? '<p role="status">İkinci model hesablayır… adətən 1–5 dəqiqə. Başqa səhifəyə keçə bilərsiniz.</p>'
      : (state.message ? '<p class="el-save__note">' + escapeHtml(state.message) + '</p>' : '') + '<button type="button" class="el-button el-button--primary" id="second-model-run">İkinci modellə yoxla</button>');
    box.querySelector('#second-model-run')?.addEventListener('click', async () => {
      try { await request('/api/results/' + payload.result_id + '/second-model', {}); } catch (error) { box.innerHTML = '<p>' + escapeHtml(error.message) + '</p>'; return; }
      refreshSecondModel(payload);
    });
    if (state.status === 'running') { pollTimer = setTimeout(() => refreshSecondModel(payload), 5000); }
    return;
  }
  const result = state.result;
  const comparison = state.comparison;
  const row = (name, first, second) => '<tr><th scope="row">' + name + '</th><td>' + first + '</td><td>' + second + '</td></tr>';
  box.innerHTML = '<div class="table-scroll"><table class="data"><thead><tr><th></th><th>Komanda tətbiqi (əsas)</th><th>İkinci model (yoxlama)</th></tr></thead><tbody>' +
    row('Artıq istehlak', '<b>' + formatNumber(summary.total_excess_kwh) + '</b> kVt·saat', formatNumber(result.total_kwh) + ' kVt·saat') +
    row('Maliyyə ekvivalenti', '<b>' + formatNumber(summary.total_excess_azn) + '</b> AZN', formatNumber((result.total_kwh || 0) * summary.tariff_azn_per_kwh) + ' AZN') +
    row('Tapıntı sayı', summary.finding_count, result.rows.length) +
    row('Proqnoz xətası (WAPE)', formatNumber(summary.model_quality?.clean_hours?.wape_pct, 1) + '% israfsız saatlar; ' + formatNumber(summary.model_quality?.all_hours?.wape_pct, 1) + '% bütün saatlar', formatNumber(result.wape_pct, 1) + '% bütün saatlar (irəliyə sınaq)') +
    '</tbody></table></div>' +
    '<h4>Tapıntılar üzrə uyğunluq: ' + comparison.confirmed + ' / ' + comparison.matches.length + ' tapıntını ikinci model də görür</h4>' +
    '<div class="table-scroll"><table class="data"><thead><tr><th>№</th><th>Dövr</th><th>Günün hissəsi</th><th style="text-align:right">Əsas, kVt·saat</th><th style="text-align:right">İkinci, kVt·saat</th></tr></thead><tbody>' +
    comparison.matches.map((match) => '<tr><td>' + match.identifier + '</td><td>' + match.start + ' – ' + match.end + '</td><td>' + escapeHtml(match.day_part) + '</td><td class="num">' + formatNumber(match.a_kwh) + '</td><td class="num">' + (match.b_kwh != null ? formatNumber(match.b_kwh) : (match.inside ? match.inside + ' sətrinin içində' : 'görmür')) + '</td></tr>').join('') +
    '</tbody></table></div>' + (comparison.b_only.length ? '<p class="muted small">Yalnız ikinci modelin göstərdiyi: ' + comparison.b_only.length + ' kiçik dövr, cəmi ' + formatNumber(comparison.b_only.reduce((sum, item) => sum + item.kwh, 0)) + ' kVt·saat.</p>' : '');
}

/* ---------------- 3. Canlı demo: yeni ölçü gəldi ---------------- */
let demoResult = null;
let needsReset = true;

export function initLiveDemo() {
  byId('manual-preset')?.addEventListener('click', fillPreset);
  byId('manual-send')?.addEventListener('click', sendReading);
  byId('manual-reset')?.addEventListener('click', resetDemo);
}

export function showLiveDemo(payload) {
  if (demoResult === payload) { return; }
  demoResult = payload;
  resetDemo();
  fillPreset();
}

function resetDemo() {
  needsReset = true;
  const log = byId('manual-log');
  if (log) { log.innerHTML = '<tr><td colspan="6" class="muted">Hələ ölçü göndərilməyib.</td></tr>'; }
}

async function fillPreset() {
  if (!demoResult) { return; }
  const daily = demoResult.daily;
  const index = daily.date.findIndex((date, position) => position > daily.date.length / 2 && new Date(date + 'T12:00Z').getUTCDay() === 0 && !daily.is_working_day[position]);
  const date = daily.date[index >= 0 ? index : 0];
  const hourly = demoResult.hourly;
  const hour = hourly.timestamp.indexOf(date + ' 14:00');
  byId('manual-date').value = date;
  byId('manual-hour').value = 14;
  byId('manual-temperature').value = hour >= 0 ? hourly.temperature[hour] : 25;
  try {
    const expected = await request('/api/alerts/expected', { result_id: demoResult.result_id, timestamp: date + ' 14:00', temperature: Number(byId('manual-temperature').value) });
    byId('manual-load').value = Math.round(expected.target_kwh * 1.6);
  } catch (error) { byId('manual-load').value = ''; }
  resetDemo();
}

async function sendReading() {
  if (!demoResult) { return; }
  const date = byId('manual-date').value;
  const hour = Number(byId('manual-hour').value);
  const load = Number(byId('manual-load').value);
  const temperature = Number(byId('manual-temperature').value);
  if (!date || !(load >= 0) || byId('manual-load').value === '') { return; }
  const timestamp = date + ' ' + String(hour).padStart(2, '0') + ':00';
  const log = byId('manual-log');
  try {
    const { observations } = await request('/api/alerts/check', {
      result_id: demoResult.result_id, readings: [{ timestamp, consumption_kwh: load, temperature }],
      reset: needsReset, source: 'manual', notify: notificationsEnabled(),
    });
    const observation = observations[0];
    if (needsReset) { log.innerHTML = ''; needsReset = false; }
    const percent = observation.target_kwh > 0 ? 100 * observation.deviation_kwh / observation.target_kwh : 0;
    let status = '<span class="el-chip el-chip--normal">Normal</span>';
    if (observation.event) { status = '<span class="el-chip el-chip--waiting">Tədbir ehtimalı</span>'; }
    else if (observation.alarm) { status = '<span class="el-chip el-chip--anomaly">XƏBƏRDARLIQ</span>'; }
    else if (observation.active && observation.deviation_kwh > 0) { status = '<span class="el-chip el-chip--anomaly">Xəbərdarlıq davam edir</span>'; }
    else if (observation.cusum > 0) { status = '<span class="el-chip el-chip--waiting">Sapma izlənir (' + formatNumber(observation.cusum, 1) + ' / ' + formatNumber(observation.threshold) + ')</span>'; }
    const advice = observation.alarm ? '<b>Tövsiyə:</b> ' + escapeHtml(observation.category_label) + ' — ' + escapeHtml(observation.measure) +
      (observation.notified ? '<br>📨 Bildiriş göndərilir: ' + escapeHtml(observation.notified.join(', ')) : '') : (observation.message ? escapeHtml(observation.message) : '');
    log.insertAdjacentHTML('afterbegin', '<tr' + (observation.alarm ? ' class="is-alarm"' : '') + '><td>' + observation.timestamp + '</td><td class="num">' + formatNumber(observation.target_kwh) + ' kVt</td><td class="num"><b>' + formatNumber(load) + ' kVt</b></td><td class="num">' + (percent > 0 ? '+' : '') + formatNumber(percent, 1) + '%</td><td>' + status + '</td><td>' + advice + '</td></tr>');
    byId('manual-hour').value = (hour + 1) % 24;
    if (hour === 23) {
      const next = new Date(date + 'T12:00Z');
      next.setUTCDate(next.getUTCDate() + 1);
      byId('manual-date').value = next.toISOString().slice(0, 10);
    }
    if (observation.notified) { setTimeout(refreshIntegrations, 5000); }
    /* Xəbərdarlıq anı səslə (Edge-in Azərbaycan səsi; Parametrlər → "Səsli izah") */
    if (observation.alarm) { mainNarrator().speak(alertSpeech({ percent, categoryLabel: observation.category_label, dailyLossAzn: observation.daily_loss_if_ignored_azn })); }
  } catch (error) {
    log.insertAdjacentHTML('afterbegin', '<tr><td colspan="6">' + escapeHtml(error.message) + '</td></tr>');
  }
}
