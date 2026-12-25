/* elyaro 3×4 təqvim (Plan W1-7, §4.3): hər il üçün 12 ay, hər gün bir xana.
   Mənbə: Rufatın "daily" sahələri (R3): status (normal | watch | excess), excess_kwh (tapıntıların günlərə dəqiq
   bölünmüş payı — günlərin cəmi = tapıntıların cəmi), excess_pct, suspects, event_flag, finding_ids, avg_temp_c,
   avg_people. Sahə yoxdursa (köhnə nəticə) ehtiyat qayda: anomaly_hours > 0 və faktiki > normal. Rəng yalnız analizin
   qərarını göstərir, UI öz həddini icad etmir.

   Rəng (dataviz yoxlanılıb): normal = açıq yaşıl #D7F5E8, normadan yuxarı = bir çalarlı qırmızı pillələr
   #F49B9B → #EE6A6A → #D94343 → #C81E1E (açıqdan tünd). Açıq yaşıl ilə ən açıq qırmızı CVD ΔE 16,3 (deutan).
   Rəng yeganə işarə deyil: normadan yuxarı günlərdə 2 px qırmızı çərçivə + "+N%" yazısı, hər xanada gün nömrəsi,
   legend və "Cədvəl kimi göstər". */
import { formatNumber, escapeHtml } from './twin/story.js';

const MONTH_NAMES = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
const WEEKDAY_SHORT = ['B.e', 'Ç.a', 'Ç', 'C.a', 'C', 'Ş', 'B'];
const WEEKDAY_LONG = ['bazar ertəsi', 'çərşənbə axşamı', 'çərşənbə', 'cümə axşamı', 'cümə', 'şənbə', 'bazar'];
const EXCESS_STEPS = [
  { limit: 10, fill: '#F49B9B', text: '#0B1F2A' },
  { limit: 25, fill: '#EE6A6A', text: '#0B1F2A' },
  { limit: 50, fill: '#D94343', text: '#FFFFFF' },
  { limit: Infinity, fill: '#C81E1E', text: '#FFFFFF' },
];
const NORMAL_FILL = '#D7F5E8';
const CELL = 30;
const GAP = 3;

let days = [];
let dayByDate = new Map();
let hourlyByDate = new Map();
let findingsByDate = new Map();
let findingById = new Map();
let tariff = 0.125;
let selectedYear = null;
let lastFocused = null;
let closeTimer = 0;

export function initCalendar() {
  const grid = document.getElementById('calendar-grid');
  grid.addEventListener('pointermove', onPointerMove);
  grid.addEventListener('pointerleave', hideTooltip);
  grid.addEventListener('click', (event) => { const cell = event.target.closest('[data-date]'); if (cell) { openDay(cell.dataset.date, cell); } });
  grid.addEventListener('keydown', (event) => {
    const cell = event.target.closest('[data-date]');
    if (cell && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openDay(cell.dataset.date, cell); }
  });
  grid.addEventListener('focusin', (event) => { const cell = event.target.closest('[data-date]'); if (cell) { showTooltip(cell.dataset.date, cell.getBoundingClientRect()); } });
  grid.addEventListener('focusout', hideTooltip);
  document.getElementById('calendar-year').addEventListener('change', (event) => { selectedYear = Number(event.target.value); drawYear(); });
  const modal = document.getElementById('day-modal');
  modal.addEventListener('click', (event) => { if (event.target === modal || event.target.closest('[data-close-day]')) { closeDay(); } });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !modal.hidden) { closeDay(); } });
}

/* Nəticədən gün siyahısı (yalnız daily/hourly/findings oxunur, nəticə dəyişdirilmir) */
export function renderCalendar(payload) {
  const started = performance.now();
  const daily = payload.daily;
  tariff = (payload.summary && payload.summary.tariff_azn_per_kwh) || tariff;
  if (!daily || !daily.date) { return; }
  findingsByDate = new Map();
  findingById = new Map((payload.findings || []).map((finding) => [finding.identifier, finding]));
  for (const finding of payload.findings || []) {
    /* Tapıntıda start_date / end_date var (gün siyahısı yox) — aralığın hər gününə bağlanır */
    if (!finding.start_date || !finding.end_date) { continue; }
    for (let stamp = Date.parse(finding.start_date + 'T00:00:00Z'); stamp <= Date.parse(finding.end_date + 'T00:00:00Z'); stamp += 86400000) {
      const date = new Date(stamp).toISOString().slice(0, 10);
      if (!findingsByDate.has(date)) { findingsByDate.set(date, []); }
      findingsByDate.get(date).push(finding);
    }
  }
  hourlyByDate = new Map();
  const hourly = payload.hourly;
  if (hourly && hourly.timestamp) {
    hourly.timestamp.forEach((stamp, index) => {
      const date = stamp.slice(0, 10);
      if (!hourlyByDate.has(date)) { hourlyByDate.set(date, []); }
      hourlyByDate.get(date).push({ hour: Number(stamp.slice(11, 13)), actual: hourly.actual[index], normal: hourly.baseline[index], occupancy: hourly.occupancy ? hourly.occupancy[index] : null });
    });
  }
  const hasCalendarFields = Array.isArray(daily.status) && Array.isArray(daily.excess_kwh);
  const pick = (field, index, fallback) => (Array.isArray(daily[field]) && daily[field][index] !== undefined && daily[field][index] !== null ? daily[field][index] : fallback);
  days = daily.date.map((date, index) => {
    const actual = daily.actual[index];
    const normal = daily.baseline[index];
    const difference = actual - normal;
    const fallbackAbove = (daily.anomaly_hours ? daily.anomaly_hours[index] > 0 : false) && difference > 0;
    const status = hasCalendarFields ? daily.status[index] : (fallbackAbove ? 'excess' : 'normal');
    const excess = hasCalendarFields ? daily.excess_kwh[index] : (fallbackAbove ? difference : 0);
    const excessPercent = pick('excess_pct', index, normal > 0 ? difference / normal * 100 : 0);
    return {
      date, actual, normal, difference, excess, excessPercent, status,
      above: status === 'excess', watch: status === 'watch',
      event: Boolean(pick('event_flag', index, false)),
      suspects: pick('suspects', index, []),
      findingIds: pick('finding_ids', index, null),
      temperature: pick('avg_temp_c', index, daily.temperature ? daily.temperature[index] : null),
      occupancy: pick('avg_people', index, null),
      workingDay: daily.is_working_day ? daily.is_working_day[index] : null,
    };
  });
  document.getElementById('calendar-grid').dataset.source = hasCalendarFields ? 'daily-fields' : 'fallback';
  dayByDate = new Map(days.map((day) => [day.date, day]));
  const years = [...new Set(days.map((day) => Number(day.date.slice(0, 4))))].sort();
  const select = document.getElementById('calendar-year');
  select.innerHTML = years.map((year) => `<option value="${year}">${year}</option>`).join('');
  select.disabled = years.length < 2;
  selectedYear = years.includes(selectedYear) ? selectedYear : years[years.length - 1];
  select.value = String(selectedYear);
  drawYear();
  document.getElementById('calendar-grid').dataset.renderMs = (performance.now() - started).toFixed(1);
}

function stepFor(day) { return EXCESS_STEPS.find((step) => day.excessPercent < step.limit); }

function drawYear() {
  const yearDays = days.filter((day) => Number(day.date.slice(0, 4)) === selectedYear);
  const aboveDays = yearDays.filter((day) => day.above);
  const aboveExcess = aboveDays.reduce((sum, day) => sum + day.excess, 0);
  const watchCount = yearDays.filter((day) => day.watch).length;
  const eventCount = yearDays.filter((day) => day.event).length;
  document.getElementById('calendar-summary').innerHTML = `<b>${aboveDays.length}</b> gün normadan yuxarı · artıq <b>${formatNumber(aboveExcess)}</b> kVt·saat (${formatNumber(aboveExcess * tariff)} AZN)${watchCount ? ` · ${watchCount} gün diqqət` : ''}${eventCount ? ` · ${eventCount} ehtimal olunan tədbir` : ''} · ${yearDays.length} günlük data`;
  const width = 7 * CELL + 6 * GAP;
  const months = MONTH_NAMES.map((name, monthIndex) => {
    const monthKey = `${selectedYear}-${String(monthIndex + 1).padStart(2, '0')}`;
    const firstWeekday = (new Date(Date.UTC(selectedYear, monthIndex, 1)).getUTCDay() + 6) % 7;
    const dayCount = new Date(Date.UTC(selectedYear, monthIndex + 1, 0)).getUTCDate();
    const rows = Math.ceil((firstWeekday + dayCount) / 7);
    const height = 6 * (CELL + GAP);
    let cells = '';
    for (let dayNumber = 1; dayNumber <= dayCount; dayNumber += 1) {
      const date = `${monthKey}-${String(dayNumber).padStart(2, '0')}`;
      const slot = firstWeekday + dayNumber - 1;
      const x = (slot % 7) * (CELL + GAP);
      const y = Math.floor(slot / 7) * (CELL + GAP);
      const day = dayByDate.get(date);
      if (!day) {
        cells += `<g class="cal-day is-empty"><rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="5"/><text x="${x + 4}" y="${y + 11}" class="cal-number">${dayNumber}</text></g>`;
        continue;
      }
      const step = day.above ? stepFor(day) : null;
      const fill = step ? step.fill : NORMAL_FILL;
      const textColor = step ? step.text : '#0B1F2A';
      const label = `${dayNumber} ${name}: ${formatNumber(day.actual)} kVt·saat${day.above ? `, artıq +${formatNumber(day.excess)} kVt·saat (+${formatNumber(day.excessPercent, 0)}%)` : day.watch ? ', diqqət: normadan bir az yuxarı, tapıntı yoxdur' : ', normal'}${day.event ? ', ehtimal olunan tədbir' : ''}`;
      cells += `<g class="cal-day${day.above ? ' is-above' : ''}${day.watch ? ' is-watch' : ''}${day.event ? ' is-event' : ''}" data-date="${date}" tabindex="0" role="button" aria-label="${escapeHtml(label)}">
        <rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="5" fill="${fill}"/>
        <text x="${x + 4}" y="${y + 11}" class="cal-number" fill="${textColor}">${dayNumber}</text>
        ${day.above ? `<text x="${x + CELL - 3}" y="${y + CELL - 4}" class="cal-percent" fill="${textColor}">${day.excessPercent < 0.5 ? '+<1' : '+' + formatNumber(Math.min(day.excessPercent, 999), 0)}</text>` : ''}
        ${day.watch ? `<text x="${x + CELL - 4}" y="${y + CELL - 4}" class="cal-percent" fill="#5B4300">!</text>` : ''}
        ${day.event ? `<circle cx="${x + CELL - 6}" cy="${y + 6}" r="3.5" class="cal-event-dot"/>` : ''}</g>`;
    }
    void rows;
    const monthAbove = days.filter((day) => day.date.startsWith(monthKey) && day.above).length;
    return `<section class="cal-month" aria-label="${name} ${selectedYear}">
      <header><h3>${name}</h3>${monthAbove ? `<span class="cal-month__badge">${monthAbove} gün</span>` : ''}</header>
      <svg viewBox="0 -16 ${width} ${height + 16}" class="cal-svg" role="group" aria-label="${name}">
        ${WEEKDAY_SHORT.map((weekday, index) => `<text x="${index * (CELL + GAP) + CELL / 2}" y="-5" class="cal-weekday">${weekday}</text>`).join('')}
        ${cells}
      </svg></section>`;
  }).join('');
  document.getElementById('calendar-grid').innerHTML = months;
  document.getElementById('calendar-table-body').innerHTML = aboveDays.map((day) => {
    const finding = findingsForDay(day)[0];
    return `<tr><td>${day.date}</td><td>${formatNumber(day.actual)}</td><td>${formatNumber(day.normal)}</td><td>+${formatNumber(day.excess)} (+${formatNumber(day.excessPercent, 0)}%)</td><td>${finding ? escapeHtml(finding.identifier + ' · ' + (finding.category_label || finding.category || '')) : '—'}</td></tr>`;
  }).join('') || '<tr><td colspan="5">Bu ildə normadan yuxarı gün yoxdur.</td></tr>';
}

/* ---------- Hover: qısa məlumat ---------- */
function onPointerMove(event) {
  const cell = event.target.closest('[data-date]');
  if (!cell) { hideTooltip(); return; }
  showTooltip(cell.dataset.date, null, event);
}
function showTooltip(date, rectangle, event) {
  const day = dayByDate.get(date);
  const tooltip = document.getElementById('calendar-tooltip');
  if (!day) { hideTooltip(); return; }
  tooltip.innerHTML = `<b>${formatDate(date)}</b><span>${formatNumber(day.actual)} kVt·saat</span>${day.above
    ? `<span class="cal-tooltip__excess">+${formatNumber(day.excess)} kVt·saat (+${formatNumber(day.excessPercent, 0)}%)</span>`
    : day.watch ? `<span class="cal-tooltip__watch">diqqət: +${formatNumber(day.excessPercent, 0)}%, tapıntı yoxdur</span>` : '<span class="cal-tooltip__normal">normal</span>'}${day.event ? '<span class="cal-tooltip__event">● ehtimal olunan tədbir</span>' : ''}`;
  tooltip.hidden = false;
  const host = document.getElementById('view-calendar').getBoundingClientRect();
  const x = event ? event.clientX : rectangle.left + rectangle.width / 2;
  const y = event ? event.clientY : rectangle.top;
  tooltip.style.left = Math.min(x - host.left + 14, host.width - tooltip.offsetWidth - 8) + 'px';
  tooltip.style.top = (y - host.top - tooltip.offsetHeight - 10) + 'px';
}
function hideTooltip() { document.getElementById('calendar-tooltip').hidden = true; }

/* ---------- Gün pəncərəsi ---------- */
function formatDate(date) {
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${MONTH_NAMES[month - 1]} ${year}`;
}
function openDay(date, trigger) {
  const day = dayByDate.get(date);
  if (!day) { return; }
  hideTooltip();
  lastFocused = trigger || document.activeElement;
  document.dispatchEvent(new CustomEvent('elyaro:day', { detail: { date, actual: Math.round(day.actual), normal: Math.round(day.normal), excess: Math.round(day.excess), excessAzn: Math.round(day.excess * tariff), status: day.status, event: day.event, findingIds: day.findingIds } }));
  const weekday = WEEKDAY_LONG[(new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7];
  const hours = hourlyByDate.get(date) || [];
  const occupancyValues = hours.map((hour) => hour.occupancy).filter((value) => value !== null && value !== undefined);
  const occupancy = day.occupancy !== null ? day.occupancy : occupancyValues.length ? occupancyValues.reduce((sum, value) => sum + value, 0) / occupancyValues.length : null;
  const findings = findingsForDay(day);
  const statusChip = day.above ? ['el-chip--anomaly', 'normadan yuxarı'] : day.watch ? ['el-chip--waiting', 'diqqət'] : ['el-chip--normal', 'normal'];
  const dayType = day.workingDay === null ? '' : day.workingDay ? 'iş günü' : 'qeyri-iş günü';
  const body = document.getElementById('day-modal-body');
  body.innerHTML = `
    <header class="day-modal__head">
      <div><p class="day-modal__eyebrow">${capitalize(weekday)}${dayType ? ' · ' + dayType : ''}</p><h2 id="day-modal-title">${formatDate(date)}</h2></div>
      <span class="el-chip ${statusChip[0]}">${statusChip[1]}</span>${day.event ? '<span class="el-chip el-chip--analysing">ehtimal olunan tədbir</span>' : ''}
      <button type="button" class="day-modal__close" data-close-day aria-label="Bağla">✕</button>
    </header>
    <div class="day-modal__numbers">
      <div><span>Faktiki</span><b>${formatNumber(day.actual)}</b><small>kVt·saat</small></div>
      <div><span>Normal (model)</span><b>${formatNumber(day.normal)}</b><small>kVt·saat</small></div>
      <div><span>Fərq</span><b>${day.difference > 0 ? '+' : ''}${formatNumber(day.difference)}</b><small>kVt·saat (faktiki − normal)</small></div>
      <div class="${day.excess > 0 ? 'is-bad' : ''}"><span>İsraf (tapıntı payı)</span><b>${day.excess > 0 ? '+' : ''}${formatNumber(day.excess)}</b><small>kVt·saat · ${formatNumber(day.excess * tariff)} AZN</small></div>
      <div><span>Temperatur</span><b>${day.temperature === null ? '—' : formatNumber(day.temperature, 1)}</b><small>°C (orta)</small></div>
      <div><span>İnsan sayı</span><b>${occupancy === null ? '—' : formatNumber(occupancy)}</b><small>nəfər (saatlıq orta)</small></div>
    </div>
    ${day.event ? '<p class="day-modal__event"><b>Ehtimal olunan tədbir / iclas:</b> qeyri-iş günü, insan sayı adi istirahət gününün pikindən xeyli çoxdur. Bu, qanuni əlavə istehlak ola bilər; israf cəminə qarışdırılmır.</p>' : ''}
    ${hours.length ? dayChartSvg(hours) : '<p class="muted">Bu gün üçün saatlıq data yoxdur.</p>'}
    ${suspectsHtml(day.suspects)}
    ${findings.length ? findings.map((finding) => `<section class="day-modal__finding">
        <h3>${escapeHtml(finding.identifier)} · ${escapeHtml(finding.category_label || finding.category || '')}</h3>
        <p><b>Ehtimal olunan səbəb</b> <span class="day-modal__hypothesis">fərziyyə</span>: ${escapeHtml(finding.cause || '—')}</p>
        <p><b>Yoxlanılmalı yer:</b> ${escapeHtml(finding.equipment_group || finding.equipment_check || '—')}${finding.hours_text ? ' · ' + escapeHtml(finding.hours_text) : ''}</p>
        ${finding.measure ? `<p><b>Tədbir:</b> ${escapeHtml(finding.measure)}</p>` : ''}</section>`).join('')
      : `<p class="muted">${day.above ? 'Gün israf dövrünə düşür, amma ayrıca tapıntı qeydi yoxdur.' : day.watch ? 'Gün normadan bir az yuxarıdır, amma israf dövrü kimi təsdiqlənməyib — baxmağa dəyər.' : 'Bu gün israf dövrü aşkarlanmayıb.'}</p>`}`;
  const modal = document.getElementById('day-modal');
  clearTimeout(closeTimer);
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add('is-open'));
  body.querySelector('[data-close-day]').focus();
}
/* Gün üçün tapıntılar: Rufatın finding_ids sahəsi, yoxdursa tapıntıların tarix aralığı */
function findingsForDay(day) {
  if (Array.isArray(day.findingIds)) { return day.findingIds.map((identifier) => findingById.get(identifier)).filter(Boolean); }
  return findingsByDate.get(day.date) || [];
}
/* Şübhəli qruplar: günün israfının tapıntı kateqoriyaları üzrə payı (analiz nəticəsi, simulyasiya deyil) */
function suspectsHtml(suspects) {
  if (!Array.isArray(suspects) || !suspects.length) { return ''; }
  return `<section class="day-modal__suspects"><h3>Şübhəli sistemlər <span class="muted small">(günün israfında payı)</span></h3>
    <ul>${suspects.map((suspect) => `<li><span>${escapeHtml(suspect.label || suspect.category || '—')}</span>
      <i style="--share:${Math.round((suspect.share || 0) * 100)}%"></i><b>${formatNumber((suspect.share || 0) * 100, 0)}%</b></li>`).join('')}</ul></section>`;
}
function capitalize(text) { return text.charAt(0).toLocaleUpperCase('az') + text.slice(1); }
function closeDay() {
  const modal = document.getElementById('day-modal');
  modal.classList.remove('is-open');
  const reduced = document.documentElement.classList.contains('motion-off');
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => { modal.hidden = true; }, reduced ? 0 : 220);
  if (lastFocused && lastFocused.focus) { lastFocused.focus(); }
}

/* 24 saatlıq faktiki vs normal (Overview qrafiki kimi theme.css --chart-* tokenləri: faktiki navy bütöv, normal tünd göy qırıq xətt) */
function dayChartSvg(hours) {
  const width = 640; const height = 200; const left = 48; const right = 26; const top = 14; const bottom = 28;
  const maximum = Math.max(...hours.map((hour) => Math.max(hour.actual || 0, hour.normal || 0)), 1) * 1.1;
  const x = (hour) => left + (hour / 23) * (width - left - right);
  const y = (value) => top + (1 - value / maximum) * (height - top - bottom);
  const path = (key) => hours.map((hour, index) => `${index ? 'L' : 'M'}${x(hour.hour).toFixed(1)},${y(hour[key] || 0).toFixed(1)}`).join('');
  const area = `${path('actual')}L${x(hours[hours.length - 1].hour).toFixed(1)},${y(0)}L${x(hours[0].hour).toFixed(1)},${y(0)}Z`;
  const ticks = [0, 0.5, 1].map((fraction) => maximum / 1.1 * fraction);
  return `<figure class="day-modal__chart"><figcaption>Saatlıq istehlak, kVt·saat <span class="day-chart-legend"><i class="is-actual"></i>Faktiki <i class="is-normal"></i>Normal</span></figcaption>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="24 saatlıq faktiki və normal istehlak">
      ${ticks.map((value) => `<line x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}" class="day-chart-grid"/><text x="${left - 6}" y="${y(value) + 4}" class="day-chart-axis" text-anchor="end">${formatNumber(value)}</text>`).join('')}
      ${[0, 6, 12, 18, 23].map((hour) => `<text x="${x(hour)}" y="${height - 8}" class="day-chart-axis" text-anchor="middle">${String(hour).padStart(2, '0')}:00</text>`).join('')}
      <path d="${area}" class="day-chart-area"/>
      <path d="${path('normal')}" class="day-chart-line day-chart-line--normal"/>
      <path d="${path('actual')}" class="day-chart-line day-chart-line--actual"/>
    </svg></figure>`;
}
