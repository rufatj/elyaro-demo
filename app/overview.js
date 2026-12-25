/* "Ümumi baxış": 3–4 böyük rəqəm, il boyu gün × saat istilik xəritəsi, "Faktiki və ML proqnozu" qrafiki, hekayə kartları.
   Detallar açılan bölmələrdədir. Texniki jarqon yoxdur. */
import { createAnalysisContext } from './twin/model.js';
import { formatNumber, formatRange, escapeHtml, storyHtml, categoryInfo, agreementBadge, modelBadgeHtml, MONTH_SHORT, savingPer, periodDuring } from './twin/story.js';
import { initOverviewSummary, renderOverviewSummary } from './overview-summary.js';
import { chartColors, CHART_LINE_WIDTH, CHART_DASH, CHART_FONT, CHART_TICK_SIZE } from './chart-colors.js';
function cssVariable(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

let heatmapMode = 'deviation';
let currentPayload = null;
let forecastChart = null;
let onShowInBuilding = null;

export function initOverview(showInBuilding) {
  onShowInBuilding = showInBuilding;
  initOverviewSummary(showInBuilding);
  document.querySelectorAll('#heatmap-mode button').forEach((button) => button.addEventListener('click', () => {
    heatmapMode = button.dataset.mode;
    document.querySelectorAll('#heatmap-mode button').forEach((other) => other.classList.toggle('on', other === button));
    if (currentPayload) { drawHeatmap(currentPayload); }
  }));
  window.addEventListener('resize', () => { if (currentPayload && document.getElementById('view-overview').classList.contains('active')) { drawHeatmap(currentPayload); } });
}

export function renderOverview(payload) {
  currentPayload = payload;
  const context = createAnalysisContext(payload);
  renderBigNumbers(context);
  renderOverviewSummary(payload, context.findings);
  drawHeatmap(payload);
  renderForecastChart(payload, context);
  renderStories(context);
  renderMachineLearningDetails(context);
}

/* ---------- Böyük rəqəmlər ---------- */
function renderBigNumbers(context) {
  const summary = context.summary;
  document.getElementById('overview-model-badge').innerHTML = (summary.data_status && summary.data_status !== 'etibarlı'
      ? `<div class="model-badge fail"><b>⚠ Data statusu: ${escapeHtml(summary.data_status)}</b><span>${escapeHtml(summary.data_status_reason || '')}</span></div>` : '')
    + modelBadgeHtml(summary)
    + (summary.co2_source ? `<span class="source-note">CO₂ əmsalı ${summary.co2_kg_per_kwh} kq/kVt·saat (Ember/OWID 2025; alternativ IFI ${summary.co2_alternative_kg_per_kwh} → ${formatNumber(summary.annual_saving_co2_tonnes_alternative, 1)} t). Tarif ${summary.tariff_azn_per_kwh} AZN/kVt·saat (Tarif Şurası, 19 saylı qərar).</span>` : '');
  const high = summary.high_confidence_findings;
  document.getElementById('overview-numbers').innerHTML = `
    <div class="big-stat danger"><div class="big-stat-value">${formatNumber(summary.total_excess_kwh)}<small>kVt·saat${summary.total_excess_uncertainty_kwh_95 ? ' ±' + formatNumber(summary.total_excess_uncertainty_kwh_95) : ''}</small></div><div class="big-stat-label">${periodDuring(summary)} israf olunub — istehlakın ${formatNumber((summary.excess_share_of_consumption || 0) * 100, 1)}%-i (${formatNumber(summary.total_excess_azn)} AZN)</div></div>
    <div class="big-stat good" title="${escapeHtml('Tarif: ' + summary.tariff_azn_per_kwh + ' AZN/kVt·saat — ' + (summary.tariff_source || '') + '. CO₂: ' + summary.co2_kg_per_kwh + ' kq/kVt·saat — ' + (summary.co2_source || ''))}"><div class="big-stat-value">${formatNumber(summary.annual_saving_azn)}<small>AZN${savingPer(summary)}</small></div><div class="big-stat-label">qənaət, baza ssenarisi — ${formatNumber(summary.annual_saving_kwh)} kVt·saat${summary.annual_saving_co2_tonnes != null ? ' · <b>' + formatNumber(summary.annual_saving_co2_tonnes, 1) + ' t CO₂' + savingPer(summary) + '</b>' : ''}</div></div>
    <div class="big-stat"><div class="big-stat-value">${summary.finding_count}<small>dövr</small></div><div class="big-stat-label">israf dövrü tapıldı${high ? ` — ${high} dövrü maşın öyrənməsi də təsdiqləyir` : ''}</div></div>
    <div class="big-stat accent"><div class="big-stat-value">${formatNumber((summary.alert_preventable_share || 0) * 100)}<small>%</small></div><div class="big-stat-label">keçmiş itkinin qarşısını canlı xəbərdarlıq alardı (${formatNumber(summary.alert_preventable_azn)} AZN)</div></div>`;
}

/* ---------- İstilik xəritəsi: gün × saat ---------- */
/* Açıq tema rəng şkalaları (dataviz: diverging = iki rəng + neytral orta, sequential = bir rəng açıqdan tünd).
   Orta (normal) = slate-100, israf = danger-600, normadan az = blue-700. */
const HEATMAP_NEUTRAL = [241, 245, 249];
const HEATMAP_ABOVE = [200, 30, 30];
const HEATMAP_BELOW = [0, 82, 204];
function mixColor(from, to, t) { return `rgb(${from.map((value, index) => Math.round(value + (to[index] - value) * t)).join(',')})`; }
function divergingColor(value, scale) {
  const raw = Math.max(-1, Math.min(1, value / scale));
  /* Kiçik (normal səs-küy) sapmalar neytral qalır — israf blokları gözə daha aydın görünür */
  const fraction = Math.sign(raw) * Math.max(0, Math.abs(raw) - 0.22) / 0.78;
  const t = Math.pow(Math.abs(fraction), 0.75);
  return mixColor(HEATMAP_NEUTRAL, fraction >= 0 ? HEATMAP_ABOVE : HEATMAP_BELOW, t);
}
function sequentialColor(fraction) {
  const stops = [HEATMAP_NEUTRAL, [147, 197, 253], [0, 82, 204], [11, 31, 42]];
  const position = Math.max(0, Math.min(1, fraction)) * (stops.length - 1);
  const lower = Math.floor(position);
  const upper = Math.min(lower + 1, stops.length - 1);
  return mixColor(stops[lower], stops[upper], position - lower);
}

function drawHeatmap(payload) {
  const canvas = document.getElementById('heatmap-canvas');
  const hourly = payload.hourly;
  if (!hourly) { return; }
  const prediction = hourly.ml_prediction || hourly.baseline;
  const dates = payload.daily.date;
  const dayIndex = Object.fromEntries(dates.map((date, index) => [date, index]));
  const width = canvas.parentElement.clientWidth;
  const leftPad = 34;
  const topPad = 46;
  const cellWidth = (width - leftPad - 6) / dates.length;
  const cellHeight = 9;
  const height = topPad + cellHeight * 24 + 22;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.height = height + 'px';
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const deviations = hourly.actual.map((value, index) => value - prediction[index]);
  const sortedAbs = deviations.map(Math.abs).sort((first, second) => first - second);
  const deviationScale = sortedAbs[Math.floor(sortedAbs.length * 0.985)] || 1;
  const maximumActual = Math.max(...hourly.actual);
  for (let index = 0; index < hourly.timestamp.length; index += 1) {
    const timestamp = hourly.timestamp[index];
    const column = dayIndex[timestamp.slice(0, 10)];
    const hour = Number(timestamp.slice(11, 13));
    context.fillStyle = heatmapMode === 'deviation' ? divergingColor(deviations[index], deviationScale) : sequentialColor(hourly.actual[index] / maximumActual);
    context.fillRect(leftPad + column * cellWidth, topPad + hour * cellHeight, Math.ceil(cellWidth), cellHeight);
  }
  /* Saat oxu */
  context.fillStyle = cssVariable('--chart-text');
  context.font = `12px ${CHART_FONT}`;
  context.textAlign = 'right';
  for (const hour of [0, 6, 12, 18, 23]) { context.fillText(String(hour).padStart(2, '0') + ':00', leftPad - 4, topPad + hour * cellHeight + 8); }
  /* Ay oxu (uzun datada sıx yazılar buraxılır) */
  context.textAlign = 'left';
  let previousMonthX = -100;
  dates.forEach((date, index) => {
    if (date.slice(8) === '01') {
      const x = leftPad + index * cellWidth;
      context.fillStyle = cssVariable('--chart-text');
      if (x - previousMonthX >= 30) {
        context.fillText(MONTH_SHORT[Number(date.slice(5, 7)) - 1], x + 3, topPad + cellHeight * 24 + 14);
        previousMonthX = x;
      }
      context.fillStyle = cssVariable('--grid-line');
      context.fillRect(x, topPad, 1, cellHeight * 24);
    }
  });
  /* Tapıntı dövrləri yuxarıda mötərizə ilə */
  context.textAlign = 'center';
  let previousLabelX = -100;
  let previousRow = 0;
  for (const finding of [...payload.findings].sort((first, second) => first.start_date.localeCompare(second.start_date))) {
    if (finding.kind === 'recurring') { continue; }
    const start = dayIndex[finding.start_date];
    const end = dayIndex[finding.end_date];
    if (start === undefined || end === undefined) { continue; }
    const x0 = leftPad + start * cellWidth;
    const x1 = leftPad + (end + 1) * cellWidth;
    const labelX = (x0 + x1) / 2;
    const row = labelX - previousLabelX < 28 ? 1 - previousRow : 0;
    previousLabelX = labelX;
    previousRow = row;
    context.fillStyle = chartColors().anomaly;
    context.fillRect(x0, topPad - 8 - row * 16, x1 - x0, 4);
    context.font = `600 12px ${CHART_FONT}`;
    context.fillText(finding.identifier, labelX, topPad - 11 - row * 16);
  }
  /* Datada boşluq ola bilər: saat (gün, saat) cütü ilə tapılır */
  const cellIndex = new Map(hourly.timestamp.map((stamp, index) => [dayIndex[stamp.slice(0, 10)] * 24 + Number(stamp.slice(11, 13)), index]));
  canvas.onmousemove = (event) => {
    const bounds = canvas.getBoundingClientRect();
    const column = Math.floor((event.clientX - bounds.left - leftPad) / cellWidth);
    const hour = Math.floor((event.clientY - bounds.top - topPad) / cellHeight);
    const tooltip = document.getElementById('heatmap-tooltip');
    if (column < 0 || column >= dates.length || hour < 0 || hour > 23) { tooltip.style.display = 'none'; return; }
    const index = cellIndex.get(column * 24 + hour);
    if (index === undefined) { tooltip.style.display = 'none'; return; }
    const deviation = deviations[index];
    tooltip.innerHTML = `<b>${escapeHtml(hourly.timestamp[index])}</b><br>Faktiki ${formatNumber(hourly.actual[index], 0)} · ML proqnozu ${formatNumber(prediction[index], 0)} kVt·saat<br><span style="color:${deviation > 0 ? 'var(--danger-text)' : 'var(--accent-text)'}">${deviation > 0 ? '+' : ''}${formatNumber(deviation, 0)} kVt·saat ${deviation > 0 ? 'artıq' : 'az'}</span>`;
    tooltip.style.left = Math.min(event.clientX - bounds.left + 12, width - 240) + 'px';
    tooltip.style.top = (event.clientY - bounds.top + 12) + 'px';
    tooltip.style.display = 'block';
  };
  canvas.onmouseleave = () => { document.getElementById('heatmap-tooltip').style.display = 'none'; };
  document.getElementById('heatmap-legend').innerHTML = heatmapMode === 'deviation'
    ? `<span>normadan az</span><i style="background:linear-gradient(90deg,${divergingColor(-deviationScale, deviationScale)},${divergingColor(0, 1)},${divergingColor(deviationScale, deviationScale)})"></i><span>normadan çox (israf)</span>`
    : `<span>az</span><i style="background:linear-gradient(90deg,${[0, 0.25, 0.5, 0.75, 1].map(sequentialColor).join(',')})"></i><span>çox istehlak</span>`;
}

/* ---------- Faktiki və ML proqnozu ---------- */
const bandsPlugin = {
  id: 'overviewBands',
  beforeDatasetsDraw(chart) {
    const bands = chart.options.plugins.overviewBands?.bands || [];
    const { ctx, chartArea, scales } = chart;
    ctx.save();
    let previousLabelX = -100;
    let previousRow = 0;
    const colors = chartColors();
    for (const band of [...bands].sort((first, second) => first.start - second.start)) {
      const x0 = scales.x.getPixelForValue(band.start) - 2;
      const x1 = scales.x.getPixelForValue(band.end) + 2;
      ctx.fillStyle = colors.anomalyBand;
      ctx.fillRect(x0, chartArea.top, x1 - x0, chartArea.bottom - chartArea.top);
      /* 4 px qırmızı işarə yuxarıda: dövr açıq zolaqda da aydın görünür */
      ctx.fillStyle = colors.anomaly;
      ctx.fillRect(x0, chartArea.top, x1 - x0, 4);
      ctx.font = `600 ${CHART_TICK_SIZE}px ${CHART_FONT}`;
      const row = x0 - previousLabelX < 36 ? 1 - previousRow : 0;
      previousLabelX = x0;
      previousRow = row;
      ctx.fillText(band.label, x0 + 4, chartArea.top + 19 + row * 16);
    }
    ctx.restore();
  }
};
function renderForecastChart(payload) {
  const daily = payload.daily;
  const prediction = daily.ml_prediction || daily.baseline;
  const labels = daily.date;
  const dateIndex = Object.fromEntries(labels.map((date, index) => [date, index]));
  const bands = payload.findings.filter((finding) => finding.kind !== 'recurring').map((finding) => ({ start: dateIndex[finding.start_date], end: dateIndex[finding.end_date], label: finding.identifier }));
  const everyMonth = labels.length > 550 ? 3 : 1;   // uzun datada yalnız rüblər yazılır
  if (forecastChart) { forecastChart.destroy(); }
  const colors = chartColors();
  const tickFont = { family: CHART_FONT, size: CHART_TICK_SIZE };
  forecastChart = new window.Chart(document.getElementById('forecast-chart'), {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'Faktiki istehlak', data: daily.actual, borderColor: colors.actual, borderWidth: CHART_LINE_WIDTH, pointRadius: 0, tension: 0.2,
          fill: { target: 1, above: colors.anomalyFill, below: 'rgba(0,0,0,0)' } },
        { label: 'ML proqnozu (normal)', data: prediction, borderColor: colors.forecast, borderWidth: CHART_LINE_WIDTH, borderDash: CHART_DASH, pointRadius: 0, tension: 0.2 }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
      scales: {
        x: { ticks: { color: colors.text, font: tickFont, maxRotation: 0, autoSkip: false, callback: (value, index) => (labels[index].slice(8) === '01' && (Number(labels[index].slice(5, 7)) - 1) % everyMonth === 0 ? MONTH_SHORT[Number(labels[index].slice(5, 7)) - 1] : '') },
          /* Şəbəkə xətti yalnız ayın 1-də (hər gün üçün xətt fonu boz edirdi) */
          grid: { color: (context) => (context.tick && labels[context.index] && labels[context.index].slice(8) === '01' ? colors.grid : 'rgba(0,0,0,0)') }, border: { color: colors.grid } },
        y: { ticks: { color: colors.text, font: tickFont, callback: (value) => formatNumber(value) }, title: { display: true, text: 'kVt·saat / gün', color: colors.text, font: tickFont }, grid: { color: colors.grid }, border: { display: false } }
      },
      plugins: {
        legend: { display: false },
        overviewBands: { bands },
        tooltip: { callbacks: {
          title: (items) => items[0].label,
          label: (item) => `${item.dataset.label}: ${formatNumber(item.raw)} kVt·saat`,
          afterBody: (items) => { const index = items[0].dataIndex; const difference = daily.actual[index] - prediction[index]; return difference > 0 ? `Artıq: ${formatNumber(difference)} kVt·saat` : ''; }
        } }
      }
    },
    plugins: [bandsPlugin]
  });
}

/* ---------- Hekayə kartları ---------- */
function renderStories(context) {
  const container = document.getElementById('story-grid');
  const findings = [...context.findings].sort((first, second) => second.excessKwh - first.excessKwh);
  /* Münsiflər üçün: hər kartın sol üst küncündə qırmızı dairədə sıra nömrəsi (1 = ən böyük itki), bir dəfə yumşaq parlayıb sönür.
     Tapıntı kodu (T03) cədvəllə əlaqə üçün kiçik yazı ilə qalır. */
  container.innerHTML = findings.map((finding, index) => {
    const info = categoryInfo(finding.category);
    return `<article class="story-card" style="--story-color:${info.color}; --story-order:${index}">
      <span class="story-number" aria-hidden="true">${index + 1}</span>
      <header><div><div class="story-zone">${escapeHtml(finding.identifier)} · ${escapeHtml(info.zone)}</div><h3>${escapeHtml(info.short)}</h3></div>
        <div class="story-kwh">${formatNumber(finding.excessKwh)}<small>kVt·saat</small></div></header>
      ${storyHtml(finding, context.tariff)}
      <div class="story-actions"><button class="story-show" data-building="${escapeHtml(finding.identifier)}" aria-label="${index + 1}-ci dövrü (${escapeHtml(finding.identifier)}) 3D binada göstər">3D binada göstər <span aria-hidden="true">→</span></button></div>
    </article>`;
  }).join('');
  container.querySelectorAll('button[data-building]').forEach((button) => button.addEventListener('click', () => onShowInBuilding && onShowInBuilding(button.dataset.building)));
}

function renderMachineLearningDetails(context) {
  const machineLearning = context.machineLearning;
  const element = document.getElementById('ml-details');
  if (!machineLearning) { element.innerHTML = '<p class="muted">ML qatı söndürülüb.</p>'; return; }
  const metrics = machineLearning.metrics;
  const agreements = context.findings.map((finding) => { const badge = agreementBadge(finding); return `<tr><td>${escapeHtml(finding.identifier)}</td><td>${escapeHtml(formatRange(finding.startDate, finding.endDate))}</td><td class="num">${formatNumber(finding.excessKwh)}</td><td class="num">${finding.mlCheck && finding.mlCheck.ml_excess_kwh !== undefined ? formatNumber(finding.mlCheck.ml_excess_kwh) : '—'}</td><td class="num">${finding.mlCheck && finding.mlCheck.isolation_day_share !== undefined ? formatNumber(finding.mlCheck.isolation_day_share * 100) + '%' : '—'}</td><td><span class="badge-pill ${badge.className}">${escapeHtml(badge.text)}</span></td></tr>`; }).join('');
  element.innerHTML = `
    <div class="ml-steps-row">
      <div class="ml-step-card"><b><span>1</span>İkinci baxış: ML normalı öyrənir</b><p>Rəsmi kVt·saat eyni gün növü, saat və temperaturun medianından hesablanır. Ayrıca yoxlama üçün ${escapeHtml(machineLearning.method)} binanın keçmiş datasından "bu saatda, bu havada, bu qədər insanla nə qədər yanmalı idi" sualını öyrənir. Faktorlar: ${escapeHtml(machineLearning.features.join(', '))}. Anomal günlər çıxarılıb model ${machineLearning.training_iterations} dəfə yenidən öyrədilib.</p></div>
      <div class="ml-step-card"><b><span>2</span>Sapmanı tap</b><p>ML sapması = faktiki − ML proqnozu. Proqnozun orta xətası ${formatNumber(metrics.mae_kwh, 1)} kVt·saat (${formatNumber(metrics.mape_percent, 1)}%) — model heç görmədiyi həftələrdə yoxlanılıb. Isolation Forest günlük profillərdə qeyri-adi günləri ayrıca tapır.</p></div>
      <div class="ml-step-card"><b><span>3</span>Səbəbi izah et</b><p>SHAP ML proqnozunda hər faktorun payını göstərir. Ehtimal olunan avadanlıq temperatur və günün hissəsinə görə qayda ilə seçilir (fərziyyə).</p></div>
    </div>
    <details class="section-details"><summary>Modelin keyfiyyəti və maşın öyrənməsi yoxlaması</summary>
      <p class="muted small">${escapeHtml(metrics.cv_scheme)}: MAE ${formatNumber(metrics.mae_kwh, 2)} kVt·saat, MAPE ${formatNumber(metrics.mape_percent, 2)}% (orta saatlıq istehlak ${formatNumber(metrics.mean_consumption_kwh, 1)} kVt·saat). Qatlar: ${metrics.folds.map((fold) => `${fold.fold}: ${formatNumber(fold.mape, 1)}%`).join(' · ')}.</p>
      <div class="table-scroll"><table class="data"><thead><tr><th>№</th><th>Dövr</th><th style="text-align:right">Əsas metod, kVt·saat</th><th style="text-align:right">ML israfı, kVt·saat</th><th style="text-align:right">Isolation Forest günləri</th><th>Razılıq</th></tr></thead><tbody>${agreements}</tbody></table></div>
    </details>`;
}
