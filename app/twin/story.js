/* Sadə dildə izahlar: tapıntı → hekayə kartı, SHAP qrafiki, qısa tur mətnləri. Texniki jarqon yoxdur. */

const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'];
export const MONTH_SHORT = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'İyn', 'İyl', 'Avq', 'Sen', 'Okt', 'Noy', 'Dek'];

export function formatNumber(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) { return '—'; }
  const fixed = Number(value).toFixed(digits);
  const [whole, fraction] = fixed.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (fraction ? ',' + fraction : '');
}
export function formatDate(isoDate, withYear = false) {
  const [year, month, day] = isoDate.split('-').map(Number);
  return day + ' ' + MONTHS[month - 1] + (withYear ? ' ' + year : '');
}
export function formatRange(startDate, endDate) {
  if (startDate === endDate) { return formatDate(startDate, true); }
  const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
  return formatDate(startDate, !sameYear) + ' – ' + formatDate(endDate, true);
}
export function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

/* Kateqoriya üçün qısa, sadə ad və rəng */
export const CATEGORY_INFO = {
  cooling: { short: 'Soyutma artıq işləyib', zone: 'Dam — çiller qurğuları', color: '#5fd4ff', effect: 'cooling' },
  ventilation: { short: 'Ventilyasiya artıq işləyib', zone: 'Dam — AHU ventilyasiya', color: '#c4b5ff', effect: 'air' },
  heating_central: { short: 'Mərkəzi isitmə artıq işləyib', zone: 'Zirzəmi — qazanxana', color: '#ff7a2a', effect: 'heating' },
  heating_individual: { short: 'Fərdi elektrik qızdırıcıları', zone: 'Ofis mərtəbələri — kabinetlər', color: '#ff9a3c', effect: 'heating' },
  constant_load: { short: 'Daim işləyən avadanlıq artıb', zone: 'Zirzəmi — server otağı', color: '#ff5f7a', effect: 'heating' },
  after_hours: { short: 'İş vaxtından sonra işıq və cihazlar', zone: 'Ofis mərtəbələri — açıq ofislər', color: '#ffd36b', effect: 'light' },
  idle_equipment: { short: 'Boş işləyən avadanlıq', zone: 'Zirzəmi — elektrik paylayıcı', color: '#ff6b6b', effect: 'none' },
  unknown: { short: 'Səbəbi dəqiqləşdirilməli israf', zone: 'Bina', color: '#ff6b6b', effect: 'none' }
};
export function categoryInfo(category) { return CATEGORY_INFO[category] || CATEGORY_INFO.unknown; }

export function agreementBadge(finding) {
  const check = finding.mlCheck;
  if (!check || !check.agreement) { return { className: '', text: 'əminlik: ' + (finding.confidence || '—') }; }
  if (check.agreement === 'yüksək əminlik') { return { className: 'high', text: '✓ ML də təsdiqləyir' }; }
  if (check.agreement === 'orta əminlik') { return { className: 'mid', text: 'bir model təsdiqləyir' }; }
  if (check.agreement === 'qayda') { return { className: 'rule', text: 'hər həftə təkrarlanır' }; }
  return { className: '', text: 'aşağı əminlik' };
}

function perHour(total, hours) { return hours > 0 ? total / hours : 0; }

/* "Niyə belə düşünürük" — rəqəmlərlə, amma sadə */
export function whyText(finding) {
  const actual = perHour(finding.actualKwh, finding.hourCount);
  const normal = perHour(finding.baselineKwh, finding.hourCount);
  const percent = Math.round((finding.relativeExcess || 0) * 100);
  const parts = [];
  if (finding.kind === 'recurring') {
    parts.push(`Qeyri-iş günlərində binada demək olar ki, kimsə yoxdur (orta ${formatNumber(finding.meanOccupancy, 0)} nəfər), amma hər saat ${formatNumber(actual, 1)} kVt·saat işlənir — iş günlərinin eyni saatlarından (eyni havada) ${percent}% çox.`);
  } else {
    parts.push(`Bu saatlarda bina orta hesabla ${formatNumber(actual, 0)} kVt·saat/saat işlədib, oxşar havada və eyni gün növündə normal ${formatNumber(normal, 0)} olmalı idi (+${percent}%).`);
    parts.push(`Orta xarici temperatur ${formatNumber(finding.meanTemperature, 1)} °C.`);
  }
  const check = finding.mlCheck;
  if (check && check.agreement === 'yüksək əminlik') { parts.push('ML modeli və müstəqil yoxlayıcı model (Isolation Forest) eyni dövrü qeyri-adi sayır.'); }
  else if (check && check.agreement === 'orta əminlik' && check.agreement_text) { parts.push(check.agreement_text + '.'); }
  return parts.join(' ');
}

export const CAUSE_DISCLAIMER = 'Fərziyyə — ümumi sayğac avadanlığı təsdiqləmir, yerində yoxlanılmalı';

/* Data 1 ildən qısadırsa heç nə illikləşdirilmir; etiketlər bunu açıq deyir */
export const savingPer = (summary) => (summary && summary.saving_basis === 'data dövrü' ? ' (data dövrü üzrə)' : '/il');
export const periodDuring = (summary) => (!summary || (summary.saving_basis !== 'data dövrü' && (summary.data_years || 1) <= 1.1) ? 'il ərzində' : 'analiz dövründə');

export function plusMinus(finding) {
  return finding.uncertaintyKwh95 ? ` ± ${formatNumber(finding.uncertaintyKwh95)}` : '';
}

export function storyHtml(finding, tariff) {
  const info = categoryInfo(finding.category);
  const badge = agreementBadge(finding);
  const dayCountText = finding.kind === 'recurring' ? `${finding.dayCount} qeyri-iş günü (bütün dövr)` : `${finding.dayCount} gün`;
  return `
    <div class="story" data-finding="${escapeHtml(finding.identifier)}">
      <div class="story-head"><b>${escapeHtml(finding.identifier)} · ${escapeHtml(info.short)}</b><span class="badge ${badge.className}">${escapeHtml(badge.text)}</span></div>
      <dl>
        <div class="story-row"><dt>Ehtimal olunan səbəb</dt><dd><span class="hypothesis-badge">${escapeHtml(CAUSE_DISCLAIMER)}</span> ${escapeHtml(finding.cause)}</dd></div>
        <div class="story-row"><dt>Nə vaxt</dt><dd>${escapeHtml(formatRange(finding.startDate, finding.endDate))} · ${escapeHtml(dayCountText)}</dd></div>
        <div class="story-row"><dt>Günün hissəsi</dt><dd>${escapeHtml(finding.dayPart)} <span class="muted">(${escapeHtml(finding.hoursText || '')})</span></dd></div>
        <div class="story-row"><dt>Niyə belə düşünürük</dt><dd>${escapeHtml(whyText(finding))}</dd></div>
        <div class="story-row"><dt>İtki</dt><dd><b style="color:#ff8f8f">${formatNumber(finding.excessKwh)}${plusMinus(finding)} kVt·saat</b> <span class="muted">(95% aralıq) ≈ ${formatNumber(finding.excessKwh * tariff)} AZN</span></dd></div>
        <div class="story-row"><dt>Nə etmək lazımdır</dt><dd>${escapeHtml(finding.measure)}</dd></div>
        <div class="story-row"><dt>Qənaət (baza ssenarisi)</dt><dd class="saving">${formatNumber(finding.savingKwh)} kVt·saat${finding.savingPer || '/il'} · ${formatNumber(finding.savingAzn)} AZN${finding.savingPer || '/il'}${finding.savingCo2Tonnes != null ? ' · ' + formatNumber(finding.savingCo2Tonnes, 1) + ' t CO₂' + (finding.savingPer || '/il') : ''}</dd></div>
      </dl>
      ${shapChartHtml(finding)}
    </div>`;
}

/* SHAP: "nə izah edir?" — normal istehlakı izah edən faktorlar və izahsız qalan hissə (israf) */
export function shapChartHtml(finding) {
  const check = finding.mlCheck;
  if (!check || !check.shap) { return ''; }
  if (finding.kind === 'recurring') {
    return `<p class="chart-caption">ML modeli bu israfı hər qeyri-iş günü gördüyü üçün onu "adi" sayır — ona görə burada iş günlərinin eyni (az insanlı) saatları ilə müqayisə istifadə olunur.</p>`;
  }
  const shap = check.shap;
  const rows = [{ label: 'İlin orta saatı (başlanğıc)', value: shap.base_kwh, kind: 'base' }];
  const factors = [...shap.factors].sort((first, second) => Math.abs(second.kwh) - Math.abs(first.kwh));
  for (const factor of factors) { if (Math.abs(factor.kwh) >= 0.5) { rows.push({ label: factor.label, value: factor.kwh, kind: factor.kwh >= 0 ? 'up' : 'down' }); } }
  const normal = shap.base_kwh + shap.factors.reduce((sum, factor) => sum + factor.kwh, 0);
  rows.push({ label: 'ML: normal istehlak', value: normal, kind: 'total' });
  rows.push({ label: 'İzahsız qalan = israf', value: shap.unexplained_kwh, kind: 'waste' });
  const maximum = Math.max(normal + Math.max(shap.unexplained_kwh, 0), ...rows.map((row) => row.value)) * 1.05;
  const width = 340;
  const labelWidth = 150;
  const barArea = width - labelWidth - 52;
  const rowHeight = 21;
  let running = 0;
  const bars = rows.map((row, index) => {
    let start;
    let end;
    if (row.kind === 'base') { start = 0; end = row.value; running = row.value; }
    else if (row.kind === 'total') { start = 0; end = row.value; }
    else if (row.kind === 'waste') { start = normal; end = normal + row.value; }
    else { start = running; end = running + row.value; running = end; }
    const x0 = labelWidth + (Math.min(start, end) / maximum) * barArea;
    const barWidth = Math.max((Math.abs(end - start) / maximum) * barArea, 1.5);
    const color = { base: '#5f6b7a', up: '#4c9bff', down: '#8a94a3', total: '#c9d3df', waste: '#ff4d4d' }[row.kind];
    const y = index * rowHeight + 4;
    const valueText = (row.kind === 'up' ? '+' : '') + formatNumber(row.value, 1);
    return `<text x="0" y="${y + 13}" class="${row.kind === 'waste' ? '' : 'shap-muted'}">${escapeHtml(row.label)}</text>
      <rect x="${x0.toFixed(1)}" y="${y + 3}" width="${barWidth.toFixed(1)}" height="13" rx="3" fill="${color}"/>
      <text x="${(x0 + barWidth + 5).toFixed(1)}" y="${y + 13}">${valueText}</text>`;
  }).join('');
  const height = rows.length * rowHeight + 8;
  const temperature = shap.factors.find((factor) => factor.feature === 'temperature');
  const caption = `Saatda orta hesabla: hava, saat və insan sayı normal istehlakı ${formatNumber(normal, 0)} kVt·saat kimi izah edir` +
    (temperature ? ` (temperaturun payı ${temperature.kwh >= 0 ? '+' : ''}${formatNumber(temperature.kwh, 1)})` : '') +
    `; ${formatNumber(shap.unexplained_kwh, 1)} kVt·saat heç bir faktorla izah olunmur — bu, israfdır.`;
  return `<div class="shap-chart"><div class="story-head"><b>Nə izah edir? (ML, SHAP)</b></div>
    <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Faktorların töhfəsi">${bars}</svg>
    <p class="chart-caption">${escapeHtml(caption)}</p></div>`;
}

/* Tur üçün 1–2 cümlə */
export function tourText(finding, tariff) {
  const info = categoryInfo(finding.category);
  const percent = Math.round((finding.relativeExcess || 0) * 100);
  const when = finding.kind === 'recurring' ? 'Hər qeyri-iş günü' : formatRange(finding.startDate, finding.endDate) + ', ' + finding.dayPart;
  return {
    title: `${info.short} — <span class="kwh">${formatNumber(finding.excessKwh)} kVt·saat</span>`,
    text: `${when}: istehlak normadan ${percent}% yüksəkdir. Ehtimal olunan səbəb (fərziyyə, yerində yoxlanılmalı): ${firstSentence(finding.cause).charAt(0).toLocaleLowerCase('az') + firstSentence(finding.cause).slice(1)} Tədbir: ${firstSentence(finding.measure)} Qənaət (baza ssenarisi) ≈ ${formatNumber(finding.savingAzn)} AZN${finding.savingPer || '/il'}.`,
    step: `${finding.identifier} · ${info.zone}`
  };
}
function firstSentence(text) {
  const clean = String(text || '').replace(/\s*\([^)]*\)/g, '').split(/\s[—–]\s|[;.]/)[0].trim();
  return clean.endsWith('.') ? clean : clean + '.';
}

/* Model keyfiyyəti badge-i (ASHRAE Guideline 14, saatlıq: CV(RMSE) ≤ 30%, |NMBE| ≤ 10%) — mühərrik B-dən götürülmüş ideya */
export function modelBadgeHtml(summary) {
  const quality = summary && summary.model_quality;
  if (!quality || !quality.clean_hours) { return ''; }
  if (quality.not_assessed) {
    return '<div class="model-badge fail"><b>⚠ Model dəqiqliyi qiymətləndirilməyib</b><span>Data qısadır — ASHRAE G14 yoxlaması üçün kifayət deyil</span></div>';
  }
  const clean = quality.clean_hours;
  const all = quality.all_hours || {};
  const title = `${quality.standard}. ${quality.method}. Görünməmiş həftələr, israf saatları xaric: CV(RMSE) ${clean.cv_rmse_pct}%, NMBE ${clean.nmbe_pct}%. `
    + `Bütün saatlarla (israf daxil): CV(RMSE) ${all.cv_rmse_pct}%, NMBE ${all.nmbe_pct}%.`;
  const text = quality.passes ? '✓ Model dəqiqliyi yoxlanılıb' : '⚠ Model dəqiqliyi həddən aşağıdır';
  return `<div class="model-badge ${quality.passes ? 'pass' : 'fail'}" title="${escapeHtml(title)}"><b>${text}</b>`
    + `<span>CV(RMSE) ${formatNumber(clean.cv_rmse_pct, 1)}% · NMBE ${formatNumber(clean.nmbe_pct, 1)}% (ASHRAE G14: ≤30% / ±10%)</span></div>`;
}
