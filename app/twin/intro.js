/* Giriş (Plan W1-10, §4.6): ən böyük tapıntılar (artıq kVt·saata görə seçilir) TARİX SIRASI ilə göstərilir, hər biri səslə
   qısa izah olunur (narrator.js: nə vaxt, nə qədər kVt·saat və manat, niyə). Solda təqvim yalnız tapıntının aylarını
   göstərir, günlər qırmızıdır; otaqdan karta xətt çəkilir (leader-line.js). Addım səs bitəndən sonra keçir; səs yoxdursa
   adi müddətlə. "Keç" həmişə görünür. Bütün bina heç vaxt qırmızı olmur: hər addımda yalnız cari tapıntının zonası yanır.
   Ana tətbiq yumşaq səs effektlərini özü çalır — bu modul hər addımda 'theta-intro-event' göndərir. */
import { formatNumber, formatRange, escapeHtml, categoryInfo } from './story.js';
import { findingSpeech, openingSpeech, estimateSpeechMs } from './speech-text.js';

export const INTRO_TIMING = { openingMs: 6000, findingMs: 8000, closingMs: 3500, maximumFindings: 4, gapAfterSpeechMs: 900 };
const MONTH_NAMES = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
const MONTH_SHORT = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'İyn', 'İyl', 'Avq', 'Sen', 'Okt', 'Noy', 'Dek'];
const WEEKDAYS = ['B.e', 'Ç.a', 'Ç', 'C.a', 'C', 'Ş', 'B'];
const $ = (selector) => document.querySelector(selector);

/* Saf funksiya (testlənir): ən böyük N tapıntı seçilir, sonra başlanğıc tarixinə görə sıralanır (yanvar → dekabr). */
export function buildIntroSteps(findings, timing = INTRO_TIMING) {
  /* Müxtəliflik: əvvəl hər növdən (category) ən böyüyü seçilir — eyni növ dalbadal təkrarlanmasın; yer qalarsa qalanlarla doldurulur. */
  const ranked = [...(findings || [])].sort((first, second) => (second.excessKwh || 0) - (first.excessKwh || 0));
  const seen = new Set();
  const top = [];
  ranked.forEach((finding) => {
    if (top.length < timing.maximumFindings && !seen.has(finding.category)) { seen.add(finding.category); top.push(finding); }
  });
  ranked.forEach((finding) => { if (top.length < timing.maximumFindings && !top.includes(finding)) { top.push(finding); } });
  top.sort((first, second) => String(first.startDate || '').localeCompare(String(second.startDate || '')) || (second.excessKwh || 0) - (first.excessKwh || 0));
  const steps = [{ kind: 'opening', durationMs: timing.openingMs }];
  top.forEach((finding, index) => steps.push({ kind: 'finding', finding, index, count: top.length, durationMs: timing.findingMs }));
  steps.push({ kind: 'closing', durationMs: timing.closingMs });
  return { steps, totalMs: steps.reduce((sum, step) => sum + step.durationMs, 0) };
}

/* Tapıntının günləri: dates varsa onlar, yoxsa başlanğıc–son aralığı. */
export function findingDates(finding) {
  if (finding.dates && finding.dates.length) { return finding.dates.map((date) => String(date).slice(0, 10)); }
  if (!finding.startDate || !finding.endDate) { return []; }
  const result = [];
  for (let time = Date.parse(finding.startDate + 'T00:00:00Z'); time <= Date.parse(finding.endDate + 'T00:00:00Z'); time += 86400000) {
    result.push(new Date(time).toISOString().slice(0, 10));
  }
  return result;
}

/* Təqvimdə göstəriləcək aylar (saf, testlənir): tapıntının başlanğıc ayından son ayına qədər; 4 aydan uzun və ya
   təkrarlanan tapıntıda isə datanın 12 ayı (kompakt). Nəticə: [{ year, month }] və görünüş ölçüsü. */
export function calendarMonths(finding, dataStart) {
  const start = String((finding && finding.startDate) || dataStart).slice(0, 7);
  const end = String((finding && finding.endDate) || start).slice(0, 7);
  const months = [];
  let [year, month] = start.split('-').map(Number);
  const [endYear, endMonth] = end.split('-').map(Number);
  while ((year < endYear || (year === endYear && month <= endMonth)) && months.length < 13) {
    months.push({ year, month: month - 1 });
    month += 1; if (month > 12) { month = 1; year += 1; }
  }
  if (!finding || finding.kind === 'recurring' || months.length > 4) {
    const [firstYear, firstMonth] = String(dataStart).slice(0, 7).split('-').map(Number);
    const year12 = [];
    for (let index = 0; index < 12; index++) { const value = firstMonth - 1 + index; year12.push({ year: firstYear + Math.floor(value / 12), month: value % 12 }); }
    return { months: year12, size: 'compact' };
  }
  return { months, size: months.length === 1 ? 'large' : months.length === 2 ? 'medium' : 'small' };
}

function isoDate(year, month, day) { return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`; }

function monthHtml({ year, month }, currentDates, otherDates, size, counter, monthIndex = 0) {
  const offset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  let cells = size === 'compact' ? '' : WEEKDAYS.map((name) => `<span class="cal3d__weekday">${name}</span>`).join('');
  for (let blank = 0; blank < offset; blank++) { cells += '<span class="cal3d__day is-blank"></span>'; }
  let inMonth = 0;
  for (let day = 1; day <= days; day++) {
    const date = isoDate(year, month, day);
    if (currentDates.has(date)) {
      counter.value++;
      const order = inMonth++;
      cells += `<span class="cal3d__day is-current" style="--k:${Math.min(order, 24)}">${size === 'compact' ? '' : day}</span>`;
    } else {
      cells += `<span class="cal3d__day${otherDates.has(date) ? ' is-other' : ''}">${size === 'compact' ? '' : day}</span>`;
    }
  }
  const name = size === 'compact' ? MONTH_SHORT[month] : `${MONTH_NAMES[month]} ${year}`;
  return `<div class="cal3d__month" style="--m:${monthIndex}"><div class="cal3d__name">${name}</div><div class="cal3d__grid">${cells}</div></div>`;
}

export function calendarHtml(title, view, currentDates, otherDates, legend = true) {
  const counter = { value: 0 };
  const months = view.months.map((month, index) => monthHtml(month, currentDates, otherDates, view.size, counter, index)).join('');
  const dayCount = [...currentDates].filter((date) => view.months.some(({ year, month }) => date.startsWith(isoDate(year, month, 1).slice(0, 7)))).length;
  return `<h3>${title}</h3><div class="cal3d cal3d--${view.size}">${months}</div>`
    + (legend ? `<p class="intro-cal__legend"><i class="is-current"></i> israf günü${dayCount ? ` · ${dayCount} gün` : ''}${otherDates.size ? ' <i class="is-other"></i> digər dövrlər' : ''}</p>` : '');
}

export function createIntro(api, { notify = () => {}, speech = null, leader = null } = {}) {
  let plan = null;
  let stepIndex = -1;
  let stepStart = 0;
  let running = false;
  let dataStart = '2025-01-01';
  let allDates = new Set();
  let narration = { state: 'idle', estimateMs: 0, doneAt: 0 };
  let countUps = [];

  /* Səslə mətn: danışılan cümlənin sətri vurğulanır, hələ deyilməyənlər solğundur (yalnız səs həqiqətən başlayanda) */
  function markSaid(index) {
    const card = $('#intro-card');
    card.classList.add('is-narrated');
    card.querySelectorAll('[data-say]').forEach((element) => {
      const say = Number(element.dataset.say);
      element.classList.toggle('is-said', say <= index);
      element.classList.toggle('is-now', say === index);
    });
  }
  function clearSaid() {
    const card = $('#intro-card');
    card.classList.remove('is-narrated');
    card.querySelectorAll('.is-now').forEach((element) => element.classList.remove('is-now'));
  }

  function narrate(text) {
    narration = { state: 'idle', estimateMs: 0, doneAt: 0 };
    if (!speech || !text) { narration.state = 'done'; narration.doneAt = stepStart; return; }
    const mine = { state: 'speaking', estimateMs: estimateSpeechMs(text), doneAt: 0 };
    narration = mine;
    $('#intro').classList.add('is-speaking');
    speech.speak(text, { onSentence: (index) => { if (narration === mine) { markSaid(index); } } }).then((result) => {
      if (narration !== mine) { return; }
      mine.state = 'done';
      mine.doneAt = result.spoken ? performance.now() : stepStart;
      $('#intro').classList.remove('is-speaking');
      clearSaid();
      if (!result.spoken && result.reason === 'no-voice') { $('#intro-voice-note').hidden = false; }
    });
  }

  function countUp(selector, value, digits = 0) {
    const element = $('#intro-card').querySelector(selector);
    if (!element) { return; }
    if (document.documentElement.classList.contains('motion-off')) { element.textContent = formatNumber(value, digits); return; }
    element.textContent = formatNumber(0, digits);
    countUps.push({ element, value, digits, start: performance.now() + 350, duration: 1100 });
  }

  function showStep(index) {
    stepIndex = index;
    stepStart = performance.now();
    countUps = [];
    clearSaid();
    const step = plan.steps[index];
    const analysis = api.state.analysis;
    const summary = analysis.summary || {};
    const tariff = analysis.tariff || summary.tariff_azn_per_kwh || 0;
    const overlay = $('#intro');
    overlay.dataset.kind = step.kind;
    $('#intro-progress').style.width = '0%';
    if (leader) { leader.hide(); }
    notify({ event: 'step', kind: step.kind, index });
    if (step.kind === 'opening') {
      api.state.liveActiveFindings = new Set();
      api.setNight(false);
      api.setPeriod('year', 0);
      api.clearSelection();
      api.setViewMode('exterior', { keepCamera: true });
      api.resetCamera();
      api.stage.controls.autoRotate = true;
      api.stage.controls.autoRotateSpeed = 0.9;
      const shown = plan.steps.length - 2;
      $('#intro-calendar').innerHTML = calendarHtml('İsraf dövrləri təqvimdə', calendarMonths(null, dataStart), new Set(), allDates, false);
      $('#intro-card').innerHTML = `<p class="intro-card__eyebrow" data-say="0">${escapeHtml(api.state.model.building.name)}<span class="intro-voice" aria-hidden="true"><i></i><i></i><i></i><i></i></span></p>
        <h2 data-say="0">Model binanın normal istehlakını öyrəndi və <b>${summary.finding_count ?? analysis.findings.length} israf dövrü</b> tapdı</h2>
        <p class="intro-card__amount" data-say="0"><span><b data-count="kwh">0</b> kVt·saat</span> · <span><b data-count="azn">0</b> AZN</span></p>
        <p class="intro-card__note" data-say="1">Ən böyük ${shown} dövrə tarix sırası ilə baxaq.</p>`;
      countUp('[data-count="kwh"]', summary.total_excess_kwh);
      countUp('[data-count="azn"]', summary.total_excess_azn);
      restartAnimation();
      narrate(openingSpeech({ buildingName: api.state.model.building.name, findingCount: summary.finding_count ?? analysis.findings.length, totalKwh: summary.total_excess_kwh, totalAzn: summary.total_excess_azn, shownCount: shown }));
      return;
    }
    if (step.kind === 'closing') {
      api.state.liveActiveFindings = null;
      api.clearSelection();
      api.setPeriod('year', 0);
      api.setNight(false);
      api.setViewMode('exterior', { keepCamera: true });
      api.resetCamera();
      api.refresh();
      $('#intro-card').innerHTML = `<p class="intro-card__eyebrow">Hazırdır<span class="intro-voice" aria-hidden="true"><i></i><i></i><i></i><i></i></span></p><h2>İndi binanı özünüz araşdırın</h2>
        <p class="intro-card__note">Mərtəbəyə klikləyin, siçanla fırladın. Girişi yan paneldəki "Giriş" düyməsi ilə yenidən baxa bilərsiniz.</p>`;
      $('#intro-calendar').innerHTML = calendarHtml('İsraf dövrləri təqvimdə', calendarMonths(null, dataStart), new Set(), allDates, false);
      restartAnimation();
      narrate('Hazırdır. İndi binanı özünüz araşdıra bilərsiniz.');
      return;
    }
    const finding = step.finding;
    const info = categoryInfo(finding.category);
    const dates = new Set(findingDates(finding));
    const isAfterHours = finding.category === 'after_hours' || finding.kind === 'recurring';
    api.setNight(isAfterHours);
    if (finding.kind === 'recurring') { api.setPeriod('year', 0); } else { api.setCustomRange(finding.startDate, finding.endDate, finding.identifier); }
    api.state.liveActiveFindings = new Set([finding.identifier]);
    api.refresh();
    api.setViewMode(isAfterHours ? 'exterior' : 'cutaway', { keepCamera: true });
    api.stage.controls.autoRotate = false;
    api.selectFinding(finding.identifier, { focus: !isAfterHours, cameraOptions: { elevation: 0.7, extraDistance: 4, duration: 1600 } });
    if (isAfterHours) { api.resetCamera(); }
    setTimeout(() => { if (running && plan.steps[stepIndex] === step) { api.stage.controls.autoRotate = true; api.stage.controls.autoRotateSpeed = 0.25; } }, 2600);
    const when = finding.kind === 'recurring' ? 'Hər qeyri-iş günü, il boyu' : `${formatRange(finding.startDate, finding.endDate)}${finding.hoursText ? ', ' + finding.hoursText : ''}`;
    const cause = String(finding.cause || '').split(/\s[—–]\s|[;.]/)[0].trim();
    const others = new Set([...allDates].filter((date) => !dates.has(date)));
    $('#intro-calendar').innerHTML = calendarHtml(`${escapeHtml(finding.identifier)} · ${escapeHtml(when.split(',')[0])}`, calendarMonths(finding, dataStart), dates, others);
    $('#intro-card').innerHTML = `<p class="intro-card__eyebrow">${step.index + 1} / ${step.count} · ${escapeHtml(finding.identifier)} · ${escapeHtml(info.zone)}<span class="intro-voice" aria-hidden="true"><i></i><i></i><i></i><i></i></span></p>
      <h2 data-say="0">${escapeHtml(finding.categoryLabel || info.short)}</h2>
      <p class="intro-card__when" data-say="1">${escapeHtml(when)}</p>
      <p class="intro-card__amount" data-say="1"><span>+<b data-count="kwh">0</b> kVt·saat</span> · <span><b data-count="azn">0</b> AZN</span></p>
      <p class="intro-card__cause" data-say="2"><span>Ehtimal olunan səbəb (fərziyyə):</span> ${escapeHtml(cause)}.</p>
      <p class="intro-card__saving" data-say="2">Qənaət (baza ssenarisi) ≈ <b>${formatNumber(finding.savingAzn)} AZN${finding.savingPer || '/il'}</b></p>`;
    countUp('[data-count="kwh"]', finding.excessKwh);
    countUp('[data-count="azn"]', finding.excessKwh * tariff);
    restartAnimation();
    if (leader) { leader.show({ roomIds: api.roomsOfFinding(finding.identifier).map((room) => room.id), card: $('#intro-card'), delayMs: 1750 }); }
    narrate(findingSpeech(finding, tariff, step.index));
  }

  function restartAnimation() {
    for (const element of [$('#intro-card'), $('#intro-calendar')]) { element.classList.remove('is-in'); void element.offsetWidth; element.classList.add('is-in'); }
  }

  function start() {
    const analysis = api.state.analysis;
    if (running || !analysis || !analysis.findings) { return false; }
    api.stopPlayback();
    if (api.tour.isRunning()) { api.tour.stop(); }
    if (api.live.isOpen()) { api.live.close(); }
    if (api.core && api.core.isActive()) { api.core.setMode('view'); }
    if (api.playback && api.state.hourMode) { api.playback.exitHourMode(); }
    plan = buildIntroSteps(analysis.findings);
    const firstStamp = analysis.hourly && analysis.hourly.timestamp ? String(analysis.hourly.timestamp[0]) : (analysis.summary && analysis.summary.period_start) || '2025-01-01';
    dataStart = /^\d{4}-\d{2}/.test(firstStamp) ? firstStamp.slice(0, 10) : '2025-01-01';
    allDates = new Set(plan.steps.filter((step) => step.kind === 'finding').flatMap((step) => findingDates(step.finding)));
    running = true;
    $('#intro-voice-note').hidden = true;
    updateVoiceButton();
    /* Elektrik skeleti (göy xətlər) giriş zamanı gizlənir: proyektorda səhnə sadə qalsın; sonda da bağlı qalır */
    if (api.building && api.state.connectionsVisible) { api.building.setConnectionsVisible(false); }
    document.getElementById('twin').classList.add('presenting', 'intro-running');
    $('#intro').hidden = false;
    notify({ event: 'start', totalMs: plan.totalMs });
    showStep(0);
    setTimeout(() => $('#intro-skip').focus({ preventScroll: true }), 50);
    return true;
  }

  function stop(reason = 'skip') {
    if (!running) { return; }
    running = false;
    narration = { state: 'idle', estimateMs: 0, doneAt: 0 };
    if (speech) { speech.cancel(); }
    if (leader) { leader.hide(); }
    clearSaid();
    $('#intro').hidden = true;
    $('#intro').classList.remove('is-speaking');
    document.getElementById('twin').classList.remove('presenting', 'intro-running');
    api.stage.controls.autoRotate = false;
    api.stage.controls.autoRotateSpeed = 0.45;
    api.state.liveActiveFindings = null;
    api.clearSelection();
    api.setPeriod('year', 0);
    api.setNight(false);
    api.showCleanExterior();
    api.resetCamera();
    api.refresh();
    notify({ event: 'end', reason });
  }

  /* Addımın müddəti: ən azı step.durationMs; səs gedirsə səs bitənə qədər + qısa fasilə */
  function stepTotalMs(step, now) {
    if (narration.state === 'speaking') {
      /* Ehtiyat: ana səhifə cavab verməsə giriş donmasın */
      if (now - stepStart > narration.estimateMs * 2 + 6000) { narration.state = 'done'; narration.doneAt = now; $('#intro').classList.remove('is-speaking'); }
      return Math.max(step.durationMs, narration.estimateMs + INTRO_TIMING.gapAfterSpeechMs);
    }
    if (narration.state === 'done') { return Math.max(step.durationMs, narration.doneAt - stepStart + INTRO_TIMING.gapAfterSpeechMs); }
    return step.durationMs;
  }

  function update(now) {
    if (!running) { return; }
    if (leader) { leader.update(now); }
    for (const item of countUps) {
      const progress = Math.min(1, Math.max(0, (now - item.start) / item.duration));
      item.element.textContent = formatNumber(item.value * (1 - Math.pow(1 - progress, 3)), item.digits);
    }
    const step = plan.steps[stepIndex];
    const progress = (now - stepStart) / stepTotalMs(step, now);
    $('#intro-progress').style.width = Math.min(progress * 100, narration.state === 'speaking' ? 96 : 100) + '%';
    if (progress >= 1 && narration.state !== 'speaking') {
      if (stepIndex + 1 < plan.steps.length) { showStep(stepIndex + 1); } else { stop('done'); }
    }
  }

  function go(offset) {
    if (!running) { return; }
    const target = stepIndex + offset;
    if (target < 0) { return; }
    if (target >= plan.steps.length) { stop('done'); return; }
    if (speech) { speech.cancel(); }
    showStep(target);
  }

  function updateVoiceButton() {
    const on = !speech || speech.enabled();
    const button = $('#intro-voice');
    button.textContent = on ? '🔊 Səs' : '🔇 Səs';
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Səsli izahı söndür' : 'Səsli izahı aç (Microsoft Edge, internet)';
  }

  $('#intro-skip').addEventListener('click', () => stop('skip'));
  $('#intro-voice').addEventListener('click', () => {
    if (!speech) { return; }
    const on = !speech.enabled();
    api.saveSettings({ narration: on });
    updateVoiceButton();
    if (!on) { speech.cancel(); narration.state = 'done'; narration.doneAt = performance.now(); $('#intro').classList.remove('is-speaking'); clearSaid(); }
  });
  document.addEventListener('keydown', (event) => {
    if (!running) { return; }
    if (event.key === 'Escape') { stop('skip'); }
    if (event.key === 'ArrowRight') { go(1); }
    if (event.key === 'ArrowLeft') { go(-1); }
  });
  return { start, stop, update, isRunning: () => running, plan: () => plan };
}
