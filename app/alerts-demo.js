/* Canlı xəbərdarlıq demosu: datanın saatlıq dəyərləri real vaxt axını kimi /api/alerts/check-ə göndərilir. */
import { createStreamCharts } from './charts.js';
import { notificationsEnabled, refreshIntegrations } from './integrations.js';
import { mainNarrator } from './narrator.js';
import { alertSpeech } from './twin/speech-text.js';

const WINDOW_HOURS = 24 * 7;
const TICK_MILLISECONDS = 250;

const demo = {
  result: null,
  position: 0,
  timer: null,
  running: false,
  busy: false,
  needsReset: true,
  charts: null,
  cards: {},
  notified: {},
  totals: { alerts: 0, excessAfterAlert: 0 },
};

function formatNumber(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) { return '—'; }
  const [integerPart, fractionPart] = Math.abs(Number(value)).toFixed(digits).split('.');
  const grouped = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return (Number(value) < 0 ? '−' : '') + grouped + (fractionPart ? ',' + fractionPart : '');
}
function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

export function initAlertDemo() {
  document.getElementById('stream-play').addEventListener('click', () => (demo.running ? pause() : play()));
  document.getElementById('stream-reset').addEventListener('click', () => resetStream());
  document.getElementById('stream-start').addEventListener('change', () => resetStream());
}

export function showAlertDemo(result) {
  if (demo.result !== result) {
    demo.result = result;
    const firstPeriod = result.findings.find((finding) => finding.kind !== 'recurring') || result.findings[0];
    const startInput = document.getElementById('stream-start');
    startInput.min = result.daily.date[0];
    startInput.max = result.daily.date[result.daily.date.length - 1];
    startInput.value = firstPeriod ? shiftDate(firstPeriod.start_date, -3) : result.daily.date[0];
    renderPresets(result);
    renderReplay(result);
    resetStream();
  }
}

function shiftDate(dateText, days) {
  const date = new Date(dateText + 'T12:00');
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function renderPresets(result) {
  const container = document.getElementById('stream-presets');
  container.innerHTML = '<span class="muted small" style="align-self:center">Tapıntıdan bir gün əvvəldən başla:</span>' + result.findings.filter((finding) => finding.kind !== 'recurring').map((finding) =>
    '<button class="btn small" data-date="' + shiftDate(finding.start_date, -2) + '">' + finding.identifier + ' · ' + finding.start_date.slice(5) + ' · ' + escapeHtml(finding.category_label) + '</button>').join('') +
    (result.findings.some((finding) => finding.kind === 'recurring') ? '<button class="btn small" data-date="' + firstWeekendEve(result) + '">Həftəsonu (təkrarlanan israf)</button>' : '');
  container.querySelectorAll('button').forEach((button) => button.addEventListener('click', () => {
    document.getElementById('stream-start').value = button.dataset.date;
    resetStream();
    play();
  }));
}

function firstWeekendEve(result) {
  const daily = result.daily;
  for (let index = 7; index < daily.date.length; index += 1) {
    if (!daily.is_working_day[index] && daily.is_working_day[index - 1]) { return daily.date[index - 1]; }
  }
  return daily.date[0];
}

function renderReplay(result) {
  const findingsById = Object.fromEntries(result.findings.map((finding) => [finding.identifier, finding]));
  const rows = result.alert_replay.map((item) => {
    const finding = findingsById[item.finding_identifier];
    return '<tr><td>' + item.finding_identifier + '</td><td>' + escapeHtml(finding?.category_label || '') + '</td><td>' + (item.first_alert || '—') + '</td>' +
      '<td class="num">' + (item.delay_hours >= 0 ? item.delay_hours + ' saat' : '—') + '</td><td class="num">' + formatNumber(item.excess_kwh) + '</td>' +
      '<td class="num"><b>' + formatNumber(item.preventable_kwh) + '</b> (' + Math.round(item.prevented_share * 100) + '%)</td></tr>';
  }).join('');
  document.getElementById('replay-table').innerHTML = '<thead><tr><th>№</th><th>Səbəb</th><th>İlk siqnal</th><th style="text-align:right">Gecikmə</th><th style="text-align:right">İsraf, kVt·saat</th><th style="text-align:right">Qarşısı alınan</th></tr></thead><tbody>' + rows + '</tbody>';
  const summary = result.summary;
  const statistics = result.alert_statistics;
  const settings = result.settings;
  document.getElementById('replay-note').textContent = 'Fərziyyə: xəbərdarlıqdan sonra ' + settings.alert_response_days + ' gün ərzində problem aradan qaldırılır. CUSUM k=' + settings.alert_cusum_reference_z + ', h=' + settings.alert_cusum_threshold +
    '. Anomaliyasız ' + statistics.clean_days + ' gündə yalançı xəbərdarlıq olan gün sayı: ' + statistics.days_with_false_alarm + '. Baza xətti bütün dövrün təmiz datasından qurulub (praktikada əvvəlki dövrün datası istifadə olunur).';
  document.getElementById('alert-kpis').innerHTML = [
    ['Xəbərdarlıqla qarşısı alınan israf', formatNumber(summary.alert_preventable_kwh) + ' kVt·saat', Math.round(summary.alert_preventable_share * 100) + '% · ' + formatNumber(summary.alert_preventable_azn) + ' AZN (təhlil olunan dövr üzrə, retrospektiv)'],
    ['Orta gecikmə', formatNumber(median(result.alert_replay.filter((item) => item.delay_hours >= 0).map((item) => item.delay_hours))) + ' saat', 'dövrün başlanğıcından ilk siqnala qədər (median)'],
    ['Yalançı xəbərdarlıq', statistics.days_with_false_alarm + ' gün', statistics.clean_days + ' anomaliyasız gün ərzində'],
  ].map(([label, value, sub]) => '<div class="kpi"><div class="kpi-label">' + escapeHtml(label) + '</div><div class="kpi-value">' + escapeHtml(value) + '</div><div class="kpi-sub">' + escapeHtml(sub) + '</div></div>').join('');
}

function median(values) {
  if (!values.length) { return 0; }
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function resetStream() {
  pause();
  if (!demo.result) { return; }
  const startDate = document.getElementById('stream-start').value;
  const index = demo.result.hourly.timestamp.findIndex((stamp) => stamp >= startDate + ' 00:00');
  demo.position = Math.max(0, index);
  demo.needsReset = true;
  demo.cards = {};
  demo.notified = {};
  demo.totals = { alerts: 0, excessAfterAlert: 0 };
  demo.charts = createStreamCharts();
  document.getElementById('alert-feed').innerHTML = '<div class="empty-state">Axını başladın — xəbərdarlıqlar burada görünəcək.</div>';
}

function play() {
  if (!demo.result) { return; }
  if (!demo.charts) { resetStream(); }
  demo.running = true;
  document.getElementById('stream-play').textContent = '❚❚ Dayandır';
  document.getElementById('live-dot').classList.add('on');
  demo.timer = setInterval(tick, TICK_MILLISECONDS);
}

function pause() {
  demo.running = false;
  clearInterval(demo.timer);
  document.getElementById('stream-play').textContent = '▶ Başlat';
  document.getElementById('live-dot').classList.remove('on');
}

async function tick() {
  if (demo.busy) { return; }
  const hourly = demo.result.hourly;
  if (demo.position >= hourly.timestamp.length) { pause(); return; }
  const speed = Number(document.getElementById('stream-speed').value);
  const batchSize = Math.max(1, Math.round(speed * TICK_MILLISECONDS / 1000));
  const readings = [];
  for (let index = demo.position; index < Math.min(hourly.timestamp.length, demo.position + batchSize); index += 1) {
    const segment = hourly.segment[index];
    readings.push({
      timestamp: hourly.timestamp[index], consumption_kwh: hourly.actual[index], temperature: hourly.temperature[index],
      is_working_day: segment !== 'non_working_day', occupancy: hourly.occupancy[index],
    });
  }
  demo.busy = true;
  try {
    const response = await fetch('/api/alerts/check', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ result_id: demo.result.result_id, readings, reset: demo.needsReset, source: 'replay', notify: notificationsEnabled() }),
    });
    const payload = await response.json();
    if (!response.ok) { throw new Error(payload.detail || 'Xəta'); }
    demo.needsReset = false;
    demo.position += readings.length;
    payload.observations.forEach(appendObservation);
    demo.charts.stream.update('none');
    demo.charts.cusum.update('none');
  } catch (error) {
    pause();
    document.getElementById('alert-feed').insertAdjacentHTML('afterbegin', '<div class="alert-card"><div class="alert-title">Əlaqə xətası</div><p>' + escapeHtml(error.message) + '</p></div>');
  } finally {
    demo.busy = false;
  }
}

function appendObservation(observation) {
  const stream = demo.charts.stream;
  const cusum = demo.charts.cusum;
  stream.data.labels.push(observation.timestamp.slice(5));
  stream.data.datasets[0].data.push(observation.consumption_kwh);
  stream.data.datasets[1].data.push(observation.target_kwh);
  cusum.data.labels.push(observation.timestamp.slice(5));
  cusum.data.datasets[0].data.push(observation.cusum);
  cusum.data.datasets[1].data.push(observation.threshold);
  const bands = stream.$anomalyBands;
  if (observation.alarm) {
    const index = stream.data.labels.length - 1;
    bands.push({ startIndex: index, endIndex: index, halfStep: true });
    addAlertCard(observation);
  }
  if (stream.data.labels.length > WINDOW_HOURS) {
    stream.data.labels.shift(); stream.data.datasets.forEach((dataset) => dataset.data.shift());
    cusum.data.labels.shift(); cusum.data.datasets.forEach((dataset) => dataset.data.shift());
    for (const band of bands) { band.startIndex -= 1; band.endIndex -= 1; }
    while (bands.length && bands[0].endIndex < 0) { bands.shift(); }
  }
}

function addAlertCard(observation) {
  const feed = document.getElementById('alert-feed');
  if (feed.querySelector('.empty-state')) { feed.innerHTML = ''; }
  const key = observation.segment + '|' + observation.active_since;
  demo.totals.alerts += 1;
  let card = demo.cards[key];
  if (!card) {
    card = document.createElement('div');
    card.className = 'alert-card';
    feed.prepend(card);
    demo.cards[key] = card;
    /* Yeni xəbərdarlıq səslə oxunur (yalnız ilk dəfə, yeniləmələr səssizdir) */
    const percent = observation.target_kwh > 0 ? 100 * observation.deviation_kwh / observation.target_kwh : 0;
    mainNarrator().speak(alertSpeech({ percent, categoryLabel: observation.category_label, dailyLossAzn: observation.daily_loss_if_ignored_azn }));
  }
  if (observation.notified) {
    demo.notified[key] = observation.notified;
    setTimeout(refreshIntegrations, 5000);   // göndərmə arxa plandadır: xəta olsa sətirdə görünsün
  }
  card.innerHTML = '<div class="alert-title">⚠ ' + escapeHtml(observation.category_label) + '<span>' + escapeHtml(observation.day_part) + ' · ' + observation.active_since + ' -dan</span></div>' +
    '<div class="status-label">Kritik · son siqnal ' + observation.timestamp + ' · sapma +' + formatNumber(observation.deviation_kwh, 1) + ' kVt·saat (z=' + observation.deviation_z + ')</div>' +
    '<p><b style="color:var(--text-primary)">Ehtimal olunan səbəb:</b> ' + escapeHtml(observation.cause) + '</p>' +
    '<p><b style="color:var(--text-primary)">Tədbir:</b> ' + escapeHtml(observation.measure) + '</p>' +
    '<p>Siqnaldan bəri yığılan artıq istehlak: <b style="color:var(--text-primary)">' + formatNumber(observation.excess_since_alert_kwh) + ' kVt·saat</b> · reaksiya olmasa cari sapma ilə gündəlik itki: <b style="color:var(--text-primary)">' +
    formatNumber(observation.daily_loss_if_ignored_kwh) + ' kVt·saat (' + formatNumber(observation.daily_loss_if_ignored_azn, 2) + ' AZN)</b></p>' +
    (demo.notified[key] ? '<p><b style="color:var(--text-primary)">📨 Bildiriş göndərilir:</b> ' + escapeHtml(demo.notified[key].join(', ')) + '</p>' : '');
}
