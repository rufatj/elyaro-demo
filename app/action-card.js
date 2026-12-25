/* Anomaliya üzrə tədbir kartı (mentorun 5 sualı): Tapıntılar səhifəsi və 3D model eyni kartı göstərir.
   Rəng qaydası: qırmızı = ölçülmüş (sayğac), sarı = ehtimal (fərziyyə), mavi = simulyasiya / ssenari. */

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}
function formatNumber(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) { return '—'; }
  const [integerPart, fractionPart] = Math.abs(Number(value)).toFixed(digits).split('.');
  const grouped = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return (Number(value) < 0 ? '−' : '') + grouped + (fractionPart ? ',' + fractionPart : '');
}
const dayText = (iso) => (iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : '');
const signed = (value) => (Number(value) > 0 ? '+' : '') + formatNumber(value, 1) + '%';
const HVAC_CATEGORIES = ['cooling', 'heating_central', 'heating_individual', 'ventilation'];

export const MARK_LEGEND = '<span class="el-mark el-mark--measured">Ölçülüb (sayğac)</span><span class="el-mark el-mark--guess">Ehtimal (fərziyyə)</span><span class="el-mark el-mark--simulated">Simulyasiya / ssenari</span>';

function addDays(iso, days) {
  const date = new Date(iso + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function actionCardHtml(finding, summary = {}) {
  const card = finding.card || {};
  const tariff = summary.tariff_azn_per_kwh || 0.125;
  const when = finding.kind === 'recurring'
    ? 'Hər qeyri-iş günü (' + dayText(finding.start_date) + ' – ' + dayText(finding.end_date) + ')'
    : dayText(finding.start_date) + ' – ' + dayText(finding.end_date) + ' · ' + escapeHtml(finding.hours_text || finding.day_part);
  /* Hər ehtimal olunan səbəb ayrıca kartdır: "Versiya 1 / 4" — nə yoxlanılır, nə edilir */
  const checkRows = card.checks || [];
  const checks = checkRows.map((row, index) => '<li class="el-act__version"><span class="el-act__version-number" title="' + (index + 1) + '-ci versiya, cəmi ' + checkRows.length + '">' + (index + 1) + '</span>' +
    '<b>' + escapeHtml(row.cause) + '</b><p><span>Necə yoxlanılır:</span> ' + escapeHtml(row.check) + '</p><p><span>Tədbir:</span> ' + escapeHtml(row.action) + '</p></li>').join('');
  const regime = card.operating_regime;
  const regimeHtml = regime ? '<details class="el-act__details" open><summary>Hansı avadanlıq işləməli, hansı yoxlanılmalıdır?</summary>' +
    '<div class="el-act__scroll"><table class="el-act__regime"><thead><tr><th>Avadanlıq</th><th>İş günü</th><th>Qeyri-iş günü</th></tr></thead><tbody>' +
    regime.rows.map((row) => '<tr' + (row.check ? ' class="is-check"' : '') + '><td>' + escapeHtml(row.equipment) + (row.check ? ' <b>yoxla</b>' : '') + '</td><td>' + escapeHtml(row.workday) + '</td><td>' + escapeHtml(row.dayoff) + '</td></tr>').join('') +
    '</tbody></table></div><p class="el-act__note">' + escapeHtml(regime.note) + '</p></details>' : '';
  const shutdown = HVAC_CATEGORIES.includes(finding.category) ? '<div class="el-act__calc" data-shutdown><b>Dinamik söndürmə</b> <span class="el-mark el-mark--simulated">model, fərz edilib</span>' +
    '<div class="el-act__row"><label>Xarici temperatur, °C<input type="number" step="0.5" name="temperature" value="' + escapeHtml(Math.round(finding.mean_temperature)) + '"></label>' +
    '<label>İnsan sayı (pikə nisbət)<select name="people"><option value="1">tam (100%)</option><option value="0.5">yarı (50%)</option><option value="0.15">az (15%)</option></select></label>' +
    '<button type="button" class="el-act__button" data-shutdown-run>Hesabla</button></div><p data-shutdown-out></p>' +
    '<p class="el-act__note">Hər gün ayrı vaxt: hava və insan sayına görə. Otağın günəşə görə istiqaməti və faktiki otaq temperaturu BMS qoşulanda əlavə olunur.</p></div>' : '';
  const after = card.after_period;
  const afterHtml = after
    ? '<p>Dövr bitəndən sonrakı ' + after.days + ' gündə eyni saatlarda normadan fərq: <b>' + signed(after.excess_pct) + '</b> (dövrdə ' + signed(finding.relative_excess * 100) + ').' +
      (after.overlaps_other_period ? ' <span class="el-act__note">Bu aralıqda başqa israf dövrü də var.</span>' : '') + '</p>'
    : (finding.kind === 'recurring' ? '<p>Təkrarlanan israf: tədbir görüldükdən sonrakı qeyri-iş günləri eyni üsulla müqayisə olunur.</p>' : '');
  const verifyDate = finding.kind === 'recurring' ? finding.start_date : addDays(finding.end_date, 1);

  /* Beş addım (mentorun 5 sualı): hər bölmə öz rəngi və növü ilə ayrıca kartdır, yuxarıda addım xəritəsi */
  const step = (number, kind, title, tag, body) => '<section class="el-act__step el-act__step--' + kind + '" data-step="' + number + '">' +
    '<h4><span class="el-act__number">' + number + '</span><span class="el-act__title">' + title + '</span><span class="el-act__tag">' + tag + '</span></h4>' + body + '</section>';
  const stepper = '<nav class="el-act__stepper" aria-label="Kartın bölmələri">' +
    [['1', 'measured', 'Problem'], ['2', 'measured', 'Sübut'], ['3', 'guess', 'Səbəb'], ['4', 'action', 'Tədbir'], ['5', 'verify', 'Effekt']]
      .map(([number, kind, label]) => '<button type="button" class="el-act__stepper-item el-act__stepper-item--' + kind + '" data-goto="' + number + '"><span>' + number + '</span>' + label + '</button>').join('') + '</nav>';
  const tiles = '<div class="el-act__tiles">' +
    '<div class="el-act__tile el-act__tile--danger"><span>Artıq istehlak</span><b>' + formatNumber(finding.excess_kwh) + '</b><small>kVt·saat' + (finding.uncertainty_kwh_95 ? ' · ±' + formatNumber(finding.uncertainty_kwh_95) + ' (95%)' : '') + '</small></div>' +
    '<div class="el-act__tile el-act__tile--danger"><span>Dəyəri</span><b>' + formatNumber(finding.excess_kwh * tariff) + '</b><small>AZN</small></div>' +
    (finding.relative_excess ? '<div class="el-act__tile"><span>Normadan</span><b>' + signed(finding.relative_excess * 100) + '</b><small>eyni şəraitdəki normal istehlaka görə</small></div>' : '') +
    '<div class="el-act__tile"><span>Nə vaxt</span><b class="el-act__tile-text">' + when + '</b></div></div>';
  const facts = '<div class="el-act__facts">' +
    '<div><span>Yoxlanılacaq avadanlıq</span>' + escapeHtml(card.equipment_to_check) + '</div>' +
    '<div><span>Tələb olunan məlumat</span>' + escapeHtml(card.required_data) + '</div>' +
    '<div><span>Məsul şəxs</span><b>' + escapeHtml(card.responsible) + '</b></div>' +
    '<div class="el-act__facts-saving"><span>Qənaət (baza ssenarisi) <i class="el-mark el-mark--simulated">ssenari</i></span><b>' + formatNumber(finding.annual_saving_kwh) + ' kVt·saat · ' + formatNumber(finding.annual_saving_azn) + ' AZN / il</b></div></div>';

  return '<div class="el-act" data-finding="' + escapeHtml(finding.identifier) + '">' +
    '<header class="el-act__head"><h3>' + escapeHtml(finding.identifier) + ' · ' + escapeHtml(card.title || finding.category_label) + '</h3><p>' + when + '</p></header>' +
    '<div class="el-act__marks">' + MARK_LEGEND + '</div>' + stepper +
    step(1, 'measured', 'Problem nədir?', 'ölçülüb', tiles) +
    step(2, 'measured', 'Sübut nədir?', 'ölçülüb (sayğac)', '<ul class="el-act__evidence">' + (card.evidence || [finding.evidence]).map((line) => '<li>' + escapeHtml(line) + '</li>').join('') + '</ul>') +
    step(3, 'guess', 'Səbəb nə ola bilər?', 'fərziyyə', '<p class="el-act__lead">' + escapeHtml(finding.cause) + '</p>' +
      (checks ? '<ol class="el-act__versions">' + checks + '</ol>' : '') + '<p class="el-act__note">' + escapeHtml(card.disclaimer || '') + '</p>') +
    step(4, 'action', 'Hansı tədbiri təklif edirik?', 'təklif', '<p class="el-act__lead">' + escapeHtml(card.measure || finding.measure) + '</p>' + facts + regimeHtml + shutdown) +
    step(5, 'verify', 'Effektivliyi necə ölçəcəyik?', 'yoxlama', '<p>' + escapeHtml(card.verification) + '</p>' + afterHtml +
      '<div class="el-act__row" data-verify><label>Tədbir tarixi<input type="date" name="action_date" value="' + escapeHtml(verifyDate) + '"></label>' +
      '<button type="button" class="el-act__button el-act__button--primary" data-verify-run>Sonrakı 14 günü yoxla</button></div><p data-verify-out></p>') +
    '</div>';
}

/* Karta aid düymələr (yoxlama və söndürmə hesabı) */
export function bindActionCard(root, resultId, finding) {
  const card = root.querySelector('.el-act');
  if (!card) { return; }
  /* Addım xəritəsi: düyməyə klik → həmin bölməyə hamar keçid və qısa vurğu */
  card.querySelectorAll('[data-goto]').forEach((button) => button.addEventListener('click', (event) => {
    event.stopPropagation();
    const target = card.querySelector('[data-step="' + button.dataset.goto + '"]');
    if (!target) { return; }
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.classList.remove('is-flash'); void target.offsetWidth; target.classList.add('is-flash');
  }));
  if (!resultId) { return; }
  const request = async (path) => {
    const response = await fetch('/api/results/' + resultId + path);
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) { throw new Error(payload.detail || 'Sorğu alınmadı'); }
    return payload;
  };
  card.querySelector('[data-verify-run]')?.addEventListener('click', async () => {
    const output = card.querySelector('[data-verify-out]');
    const date = card.querySelector('[name="action_date"]').value;
    output.textContent = 'Hesablanır…';
    try {
      const check = await request('/verify?finding=' + encodeURIComponent(finding.identifier) + '&action_date=' + encodeURIComponent(date));
      output.innerHTML = dayText(check.after.start) + ' tarixindən ' + check.after.days + ' gün: faktiki <b>' + formatNumber(check.after.actual_kwh) + '</b>, normal ' + formatNumber(check.after.normal_kwh) +
        ' kVt·saat → fərq <b>' + signed(check.after.excess_pct) + '</b> (dövrdə ' + signed(check.during_excess_pct) + '). Dövrdəki səviyyə ilə müqayisədə qarşısı alınan: <b>' +
        formatNumber(check.avoided_kwh) + '</b> kVt·saat (' + formatNumber(check.avoided_azn) + ' AZN).' + (check.after.overlaps_other_period ? ' <span class="el-act__note">Aralıqda başqa israf dövrü var.</span>' : '');
    } catch (error) { output.textContent = error.message; }
  });
  card.querySelector('[data-shutdown-run]')?.addEventListener('click', async () => {
    const output = card.querySelector('[data-shutdown-out]');
    const temperature = card.querySelector('[name="temperature"]').value;
    const people = card.querySelector('[name="people"]').value;
    try {
      const advice = await request('/shutdown?temperature=' + encodeURIComponent(temperature) + '&people_share=' + encodeURIComponent(people));
      output.innerHTML = 'HVAC-ı <b>' + escapeHtml(advice.stop_at) + '</b>-da dayandırmaq olar (iş gününün sonundan ' + advice.minutes + ' dəqiqə əvvəl; ' + escapeHtml(advice.mode) + '): ' + escapeHtml(advice.reason) + '.';
    } catch (error) { output.textContent = error.message; }
  });
}
