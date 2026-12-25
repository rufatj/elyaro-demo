/* İdarəetmə paneli — yuxarı hissə (elyaro): 4 KPI kartı, aylıq sahə qrafiki (faktiki və normal), səmərəlilik dairəsi
   və tövsiyə kartı. Bütün rəqəmlər real analiz nəticəsindən (payload.summary, payload.daily, findings) götürülür.
   Sadə SVG, əlavə paket yoxdur. Rənglər theme.css --chart-* tokenlərindəndir: faktiki = navy bütöv xətt,
   normal = tünd göy qırıq xətt (rəng tək işarə deyil); dairə tək dəyərli ölçücüdür (boz iz üzərində). */
import { formatNumber, escapeHtml, MONTH_SHORT } from './twin/story.js';
import { chartColors } from './chart-colors.js';

let SERIES_ACTUAL = '#0B1F2A';
let SERIES_NORMAL = '#0052CC';
const SVG_NS = 'http://www.w3.org/2000/svg';
const MONTH_FULL = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];

const ICONS = {
  consumption: 'M13 2 4 14h7l-1 8 9-12h-7l1-8z',
  excess: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  money: 'M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.3 4.5 3-2 3-4.5 3-4.5-1.3-4.5-3',
  co2: 'M5 19c0-8 6-14 15-14 0 9-6 15-14 15H5zM5 19l7-7',
  arrow: 'M5 12h14M13 6l6 6-6 6',
};

let lastPayload = null;
let onOpenFinding = null;

function icon(path) { return `<svg viewBox="0 0 24 24" aria-hidden="true" class="el-kpi__svg"><path d="${path}"/></svg>`; }

/* Gündəlik sıralardan aylıq cəmlər (faktiki və normal = ML proqnozu, yoxdursa baza xətti) */
export function monthlyTotals(daily) {
  const normalSeries = daily.ml_prediction || daily.baseline || [];
  const months = new Map();
  daily.date.forEach((date, index) => {
    const key = date.slice(0, 7);
    if (!months.has(key)) { months.set(key, { key, month: Number(date.slice(5, 7)) - 1, actual: 0, normal: 0, days: 0 }); }
    const entry = months.get(key);
    const actual = daily.actual[index];
    const normal = normalSeries[index];
    if (actual != null && normal != null) { entry.actual += actual; entry.normal += normal; entry.days += 1; }
  });
  return [...months.values()].filter((entry) => entry.days > 0);
}

export function initOverviewSummary(openFinding) {
  onOpenFinding = openFinding;
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (lastPayload && document.getElementById('view-overview').classList.contains('active')) { renderMonthlyChart(lastPayload); } }, 120);
  });
}

export function renderOverviewSummary(payload, findings) {
  lastPayload = payload;
  renderKpis(payload.summary);
  renderMonthlyChart(payload);
  renderDonut(payload.summary);
  renderRecommendation(findings, payload.summary);
  renderManualInputs(payload.manual_inputs || []);
}

/* ---------- Əl ilə daxil edilən data (W1-6): nəticədə olduğu kimi göstərilir; hesablamaya hələ daxil deyil ---------- */
const MANUAL_CATEGORY_NAMES = {
  chiller: 'Çiller', ahu: 'AHU / ventilyasiya', split_ac: 'Kondisioner (split)', vrf: 'VRF', fan_coil: 'Fan-coil', boiler: 'Qazan', pump: 'Nasos',
  electric_heater: 'Elektrik qızdırıcı', water_heater: 'Su qızdırıcısı', jet_fan: 'Parkinq ventilyatoru', lift: 'Lift', server_rack: 'Server', ups: 'UPS',
  lighting: 'İşıqlandırma', pc: 'Kompüterlər', kitchen: 'Mətbəx avadanlığı', system: 'Sistem', other: 'Digər'
};
function renderManualInputs(items) {
  const section = document.getElementById('overview-manual');
  if (!section) { return; }
  section.hidden = items.length === 0;
  if (!items.length) { section.innerHTML = ''; return; }
  const totalDaily = items.reduce((sum, item) => sum + (item.daily_kwh || 0), 0);
  const used = items.some((item) => item.used_in_calculation);
  section.innerHTML = `<header class="el-manual-summary__head"><h3>Əl ilə daxil edilən data</h3>
      <span class="el-chip ${used ? 'el-chip--active' : 'el-chip--waiting'}">${used ? 'hesablamaya daxildir' : 'hesablamaya hələ daxil deyil'}</span></header>
    <table class="el-manual-summary__table"><thead><tr><th scope="col">Ad</th><th scope="col">Növ</th><th scope="col">Mərtəbə</th><th scope="col" class="num">Güc, kW</th><th scope="col" class="num">Saat/gün</th><th scope="col" class="num">kVt·saat/gün</th></tr></thead>
    <tbody>${items.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(MANUAL_CATEGORY_NAMES[item.category] || item.category)}</td><td>${item.floor ?? '—'}</td><td class="num">${formatNumber(item.rated_kw, 1)}</td><td class="num">${formatNumber(item.hours_per_day, 1)}</td><td class="num">${formatNumber(item.daily_kwh, 1)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="5">Cəmi (gündəlik, istifadəçinin dəyərləri)</td><td class="num">${formatNumber(totalDaily, 1)}</td></tr></tfoot></table>
    <p class="muted small">Bu qeydlərin avadanlıq qruplarına bağlanması hazırlanır (analiz komandası, R-W1-4). Hələlik yuxarıdakı rəqəmlərə təsir etmir.</p>`;
}

/* ---------- KPI kartları ---------- */
function renderKpis(summary) {
  const consumptionMwh = summary.total_consumption_kwh != null ? summary.total_consumption_kwh / 1000 : null;
  const period = summary.period_start && summary.period_end ? `${summary.period_start.slice(0, 10)} – ${summary.period_end.slice(0, 10)}` : '';
  const high = summary.high_confidence_findings;
  const cards = [
    { icon: ICONS.consumption, tone: 'neutral', label: 'Ümumi istehlak', value: consumptionMwh != null ? formatNumber(consumptionMwh, 1) : '—', unit: 'MVt·saat', note: period },
    { icon: ICONS.excess, tone: 'danger', label: 'Artıq enerji (israf)', value: formatNumber(summary.total_excess_kwh), unit: 'kVt·saat',
      note: `istehlakın ${formatNumber((summary.excess_share_of_consumption || 0) * 100, 1)}%-i · ${summary.finding_count} dövr${high ? ` (${high} dövrü maşın öyrənməsi də təsdiqləyir)` : ''}`, noteTone: 'bad' },
    { icon: ICONS.money, tone: 'warning', label: 'Artıq istehlakın dəyəri', value: formatNumber(summary.total_excess_azn), unit: 'AZN',
      note: summary.annual_saving_azn != null ? `qənaət (baza ssenarisi): ${formatNumber(summary.annual_saving_azn)} AZN${summary.saving_basis === 'data dövrü' ? ' (data dövrü üzrə)' : '/il'}` : `tarif ${summary.tariff_azn_per_kwh} AZN/kVt·saat` },
    { icon: ICONS.co2, tone: 'normal', label: 'İsrafın CO₂ izi', value: summary.total_excess_co2_tonnes != null ? formatNumber(summary.total_excess_co2_tonnes, 1) : '—', unit: 't CO₂',
      note: summary.co2_kg_per_kwh != null ? `${formatNumber(summary.co2_kg_per_kwh, 4)} kq/kVt·saat` : '' },
  ];
  document.getElementById('overview-kpis').innerHTML = cards.map((card) => `
    <article class="el-card el-kpi el-kpi--${card.tone}">
      <div class="el-kpi__icon">${icon(card.icon)}</div>
      <div class="el-kpi__label">${card.label}</div>
      <div class="el-kpi__value">${card.value}<small>${card.unit}</small></div>
      <div class="el-kpi__delta${card.noteTone === 'bad' ? ' el-kpi__delta--bad' : ' el-kpi__delta--muted'}">${escapeHtml(card.note)}</div>
    </article>`).join('');
}

/* ---------- Aylıq sahə qrafiki ---------- */
function niceMaximum(value) {
  const exponent = Math.pow(10, Math.floor(Math.log10(value || 1)));
  const fraction = value / exponent;
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((candidate) => fraction <= candidate);
  return step * exponent;
}
function element(name, attributes = {}, parent = null) {
  const node = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  if (parent) { parent.appendChild(node); }
  return node;
}

function renderMonthlyChart(payload) {
  const host = document.getElementById('monthly-chart');
  const tooltip = document.getElementById('monthly-tooltip');
  const months = monthlyTotals(payload.daily);
  host.querySelector('svg')?.remove();
  renderMonthlyTable(months);
  if (!months.length) { return; }
  const width = Math.max(320, host.clientWidth);
  const height = 300;
  const pad = { left: 72, right: 18, top: 30, bottom: 36 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const maximum = niceMaximum(Math.max(...months.map((entry) => Math.max(entry.actual, entry.normal))) * 1.05);
  const step = months.length > 1 ? plotWidth / (months.length - 1) : 0;
  const x = (index) => pad.left + index * step;
  const y = (value) => pad.top + plotHeight - (value / maximum) * plotHeight;

  ({ actual: SERIES_ACTUAL, forecast: SERIES_NORMAL } = chartColors());
  const svg = element('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Aylıq istehlak: faktiki və normal' });
  const defs = element('defs', {}, svg);
  const gradient = element('linearGradient', { id: 'monthly-area-gradient', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  element('stop', { offset: '0%', 'stop-color': SERIES_NORMAL, 'stop-opacity': 0.16 }, gradient);
  element('stop', { offset: '100%', 'stop-color': SERIES_NORMAL, 'stop-opacity': 0.02 }, gradient);

  /* Arxa tor (zəif) və Y oxu */
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = (maximum / 4) * tick;
    element('line', { x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value), class: 'el-chart__grid' }, svg);
    const label = element('text', { x: pad.left - 10, y: y(value) + 5, 'text-anchor': 'end', class: 'el-chart__axis' }, svg);
    label.textContent = formatNumber(value / 1000, Number.isInteger(maximum / 4 / 1000) ? 0 : 1);
  }
  const unit = element('text', { x: pad.left - 10, y: pad.top - 14, 'text-anchor': 'end', class: 'el-chart__axis el-chart__unit' }, svg);
  unit.textContent = 'MVt·saat';
  months.forEach((entry, index) => {
    const label = element('text', { x: x(index), y: height - 10, 'text-anchor': 'middle', class: 'el-chart__axis' }, svg);
    label.textContent = months.length <= 14 || entry.month % 3 === 0 ? MONTH_SHORT[entry.month] : '';
  });

  const linePath = (key) => months.map((entry, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(entry[key]).toFixed(1)}`).join('');
  element('path', { d: `${linePath('actual')}L${x(months.length - 1)},${y(0)}L${x(0)},${y(0)}Z`, fill: 'url(#monthly-area-gradient)' }, svg);
  element('path', { d: linePath('normal'), class: 'el-chart__line', stroke: SERIES_NORMAL, 'stroke-dasharray': '7 5' }, svg);
  element('path', { d: linePath('actual'), class: 'el-chart__line', stroke: SERIES_ACTUAL }, svg);

  /* Hover qatı: şaquli xətt + nöqtələr + tooltip; hədəf zonası hər ay üçün tam sütun */
  const crosshair = element('line', { y1: pad.top, y2: pad.top + plotHeight, class: 'el-chart__crosshair', visibility: 'hidden' }, svg);
  const dotNormal = element('circle', { r: 5, fill: SERIES_NORMAL, class: 'el-chart__dot', visibility: 'hidden' }, svg);
  const dotActual = element('circle', { r: 5, fill: SERIES_ACTUAL, class: 'el-chart__dot', visibility: 'hidden' }, svg);
  const hitWidth = step || plotWidth;
  months.forEach((entry, index) => {
    const hit = element('rect', { x: x(index) - hitWidth / 2, y: pad.top, width: hitWidth, height: plotHeight + pad.bottom, fill: 'transparent', tabindex: 0,
      'aria-label': `${MONTH_FULL[entry.month]}: faktiki ${formatNumber(entry.actual)} kVt·saat, normal ${formatNumber(entry.normal)} kVt·saat` }, svg);
    const show = () => {
      crosshair.setAttribute('x1', x(index)); crosshair.setAttribute('x2', x(index)); crosshair.setAttribute('visibility', 'visible');
      dotActual.setAttribute('cx', x(index)); dotActual.setAttribute('cy', y(entry.actual)); dotActual.setAttribute('visibility', 'visible');
      dotNormal.setAttribute('cx', x(index)); dotNormal.setAttribute('cy', y(entry.normal)); dotNormal.setAttribute('visibility', 'visible');
      const difference = entry.actual - entry.normal;
      tooltip.innerHTML = `<b>${MONTH_FULL[entry.month]} ${entry.key.slice(0, 4)}</b>
        <span><i class="el-legend-swatch" style="--swatch:${SERIES_ACTUAL}"></i>Faktiki<em>${formatNumber(entry.actual)} kVt·saat</em></span>
        <span><i class="el-legend-swatch el-legend-swatch--dashed" style="--swatch:${SERIES_NORMAL}"></i>Normal<em>${formatNumber(entry.normal)} kVt·saat</em></span>
        <span class="${difference > 0 ? 'el-tooltip__bad' : ''}">Fərq<em>${difference > 0 ? '+' : ''}${formatNumber(difference)} kVt·saat</em></span>`;
      tooltip.hidden = false;
      const fitsRight = x(index) + 14 + tooltip.offsetWidth <= width;
      tooltip.style.left = Math.max(0, fitsRight ? x(index) + 14 : x(index) - tooltip.offsetWidth - 14) + 'px';
      tooltip.style.top = Math.max(0, y(Math.max(entry.actual, entry.normal)) - 20) + 'px';
    };
    const hide = () => { [crosshair, dotActual, dotNormal].forEach((node) => node.setAttribute('visibility', 'hidden')); tooltip.hidden = true; };
    hit.addEventListener('pointerenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('blur', hide);
  });
  host.insertBefore(svg, tooltip);
}

function renderMonthlyTable(months) {
  document.getElementById('monthly-table-body').innerHTML = months.map((entry) => {
    const difference = entry.actual - entry.normal;
    return `<tr><th scope="row">${MONTH_FULL[entry.month]}</th><td>${formatNumber(entry.actual)}</td><td>${formatNumber(entry.normal)}</td><td>${difference > 0 ? '+' : ''}${formatNumber(difference)}</td></tr>`;
  }).join('');
}

/* ---------- Səmərəlilik dairəsi: istehlakın israf olmayan hissəsi ---------- */
function renderDonut(summary) {
  const share = Math.max(0, Math.min(1, 1 - (summary.excess_share_of_consumption || 0)));
  const radius = 72;
  const circumference = 2 * Math.PI * radius;
  document.getElementById('overview-donut').innerHTML = `
    <h3 class="el-card__title">Enerji səmərəliliyi</h3>
    <div class="el-donut">
      <svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label="Səmərəlilik ${formatNumber(share * 100, 1)} faiz">
        <circle cx="90" cy="90" r="${radius}" class="el-donut__track"/>
        <circle cx="90" cy="90" r="${radius}" class="el-donut__value" stroke-dasharray="${(share * circumference).toFixed(1)} ${circumference.toFixed(1)}" transform="rotate(-90 90 90)"/>
      </svg>
      <div class="el-donut__center"><b>${formatNumber(share * 100, 1)}<small>%</small></b><span>səmərəli</span></div>
    </div>
    <p class="el-donut__note">İstehlakın <b>${formatNumber((summary.excess_share_of_consumption || 0) * 100, 1)}%</b>-i israfdır.${summary.alert_preventable_share != null ? ` Xəbərdarlıq o vaxt olsaydı, həmin itkinin <b>${formatNumber(summary.alert_preventable_share * 100)}%</b>-nin (${formatNumber(summary.alert_preventable_azn)} AZN) qarşısını almaq olardı — keçmiş dövr üzrə.` : ''}</p>`;
}

/* ---------- Tövsiyə kartı: ən böyük israf dövrünün tədbiri ---------- */
function renderRecommendation(findings, summary) {
  const container = document.getElementById('overview-recommendation');
  const top = [...findings].filter((finding) => finding.measure).sort((first, second) => second.excessKwh - first.excessKwh)[0];
  if (!top) { container.hidden = true; return; }
  container.hidden = false;
  container.innerHTML = `
    <div class="el-recommendation__eyebrow">Tövsiyə · analizə əsasən</div>
    <div class="el-recommendation__title">${escapeHtml(top.identifier)} · ${escapeHtml(top.categoryLabel || '')}</div>
    <p class="el-recommendation__text">${escapeHtml(top.measure)}</p>
    <div class="el-recommendation__footer">
      <span>${top.savingAzn != null ? `Qənaət (baza ssenarisi): <b>${formatNumber(top.savingAzn)} AZN${top.savingPer || '/il'}</b>` : `İsraf: <b>${formatNumber(top.excessKwh)} kVt·saat</b>`}</span>
      <button type="button" class="el-button el-button--primary el-button--icon" id="recommendation-open" aria-label="${escapeHtml(top.identifier)} dövrünü 3D binada göstər" title="3D binada göstər">${icon(ICONS.arrow)}</button>
    </div>`;
  document.getElementById('recommendation-open').addEventListener('click', () => onOpenFinding && onOpenFinding(top.identifier));
}
