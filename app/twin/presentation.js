/* Təqdimat turu (Demo Day avtomatik turu) və real vaxt xəbərdarlıq demosu. */
import { formatNumber, formatRange, escapeHtml, categoryInfo, tourText, savingPer, periodDuring } from './story.js';
import { chartColors, CHART_LINE_WIDTH, CHART_DASH } from '../chart-colors.js';
import { findingSpeech, openingSpeech, numberWords, spokenAmount, estimateSpeechMs } from './speech-text.js';

const $ = (selector) => document.querySelector(selector);
/* Addımın ən qısa müddəti; səsli izah gedirsə addım səs bitəndən GAP_AFTER_SPEECH_MS sonra keçir */
const STEP_DURATION_MS = 8000;
const GAP_AFTER_SPEECH_MS = 1200;

/* =========================================================
   TƏQDİMAT TURU
   ========================================================= */
export function createTour(api, { speech = null, leader = null } = {}) {
  let steps = [];
  let narration = { state: 'idle', estimateMs: 0, doneAt: 0 };
  let stepIndex = -1;
  let stepStart = 0;
  let paused = false;
  let pausedAt = 0;
  let running = false;
  let savedState = null;

  function buildSteps() {
    const result = [];
    const analysis = api.state.analysis;
    const summary = analysis ? analysis.summary : null;
    result.push({
      kind: 'intro',
      step: 'Giriş',
      title: `${escapeHtml(api.state.model.building.name)} · enerji israfının xəritəsi`,
      text: summary
        ? `${formatNumber(summary.hours)} saatlıq sayğac datası analiz edildi. Normal istehlak eyni gün növü, saat və xarici temperaturdakı günlərdən hesablandı və ${summary.finding_count} israf dövrü tapıldı: cəmi <b>${formatNumber(summary.total_excess_kwh)} kVt·saat</b> (${formatNumber(summary.total_excess_azn)} AZN).`
        : 'Bina modeli: otaqlar, avadanlıq və enerji axınları. Analiz yükləndikdə ehtimal olunan israf zonaları burada sarı yanacaq.'
    });
    const moments = analysis && analysis.hourly && api.playback ? chooseMoments(analysis) : null;
    if (moments) {
      result.push({ kind: 'night', hourIndex: moments.night, step: 'Gecə · bina boşdur', title: '', text: '' });
      result.push({ kind: 'day', hourIndex: moments.day, step: 'Gündüz · bina doludur', title: '', text: '' });
    }
    if (analysis) {
      /* Ən böyük tapıntılar seçilir, göstərilmə sırası isə tarixə görədir (yanvar → dekabr) */
      const findings = [...analysis.findings].sort((first, second) => second.excessKwh - first.excessKwh).slice(0, moments ? 4 : analysis.findings.length)
        .sort((first, second) => String(first.startDate).localeCompare(String(second.startDate)) || second.excessKwh - first.excessKwh);
      findings.forEach((finding, index) => {
        const text = tourText(finding, analysis.tariff);
        result.push({ kind: 'finding', finding, index, step: text.step, title: text.title, text: text.text });
      });
    }
    if (moments) { result.push({ kind: 'meter', hourIndex: moments.day, step: 'Model vs sayğac', title: '', text: '' }); }
    result.push({ kind: 'summary' });
    return result;
  }

  /* Turun anları datadan seçilir: gündüz — ən böyük tapıntının dövründə, iş günü 11:00, insan sayı ən çox olan saat;
     gecə — həmin tarixə ən yaxın, təkrarlanan (qeyri-iş günü) israfın aktiv olduğu gecə 02:00 */
  function chooseMoments(analysis) {
    const hourly = analysis.hourly;
    const stamps = hourly.timestamp.map(String);
    const top = [...analysis.findings].filter((finding) => finding.kind !== 'recurring').sort((first, second) => second.excessKwh - first.excessKwh)[0];
    let day = -1;
    stamps.forEach((stamp, index) => {
      if (stamp.slice(11, 13) !== '11') { return; }
      if (top && top.dates && top.dates.length && !top.dates.includes(stamp.slice(0, 10))) { return; }
      if (day < 0 || (hourly.occupancy[index] || 0) > (hourly.occupancy[day] || 0)) { day = index; }
    });
    if (day < 0) { day = stamps.findIndex((stamp) => stamp.slice(11, 13) === '11'); }
    const dayDate = Date.parse(stamps[day].slice(0, 10));
    let night = -1; let bestDistance = Infinity;
    stamps.forEach((stamp, index) => {
      if (stamp.slice(11, 13) !== '02') { return; }
      const active = api.playback.activeFindingsAt(index);
      if (!active.size) { return; }
      const distance = Math.abs(Date.parse(stamp.slice(0, 10)) - dayDate);
      if (distance < bestDistance) { bestDistance = distance; night = index; }
    });
    if (night < 0) { night = stamps.findIndex((stamp) => stamp.slice(11, 13) === '02'); }
    return { day, night };
  }
  function formatHour(index) { const stamp = String(api.state.analysis.hourly.timestamp[index]); return stamp.slice(8, 10) + '.' + stamp.slice(5, 7) + '.' + stamp.slice(0, 4) + ' ' + stamp.slice(11, 16); }

  /* Saat anı: playback həmin saata keçir, səma avtomatik (real günəş), insanlar və işıqlar datadan */
  function showMoment(step) {
    const hourly = api.state.analysis.hourly;
    api.clearSelection();
    api.state.liveActiveFindings = null;
    api.playback.enterHourMode();
    api.playback.setSkyMode('auto');
    api.playback.setHour(step.hourIndex, { force: true });
    const people = Number(hourly.occupancy[step.hourIndex]) || 0;
    const measured = Number(hourly.actual[step.hourIndex]);
    const normal = hourly.prediction ? Number(hourly.prediction[step.hourIndex]) : null;
    const active = [...(api.state.liveActiveFindings || [])];
    const computed = api.equipment ? api.equipment.fresh() : null;
    const context = computed && computed.contexts ? computed.contexts.contexts[step.hourIndex] : null;
    if (step.kind === 'night') {
      api.state.showStandby = true;
      const standby = context ? api.playback.standbySummary(context) : null;
      api.setViewMode('exterior', { keepCamera: true });
      api.resetCamera();
      $('#tour-title').innerHTML = `${escapeHtml(formatHour(step.hourIndex))} · bina boşdur, amma işıqlar yanır`;
      $('#tour-text').innerHTML = `Datada binada cəmi <b>${formatNumber(people)} nəfər</b> var, sayğac isə <b>${formatNumber(measured)} kVt·saat</b> göstərir${normal !== null ? ` (normal ${formatNumber(normal)})` : ''}. ${active.length ? `Aktiv israf: <b>${escapeHtml(active.join(', '))}</b>.` : ''} ${standby ? `Cihaz modelinə görə gecə də işləyənlər: ${escapeHtml(standby.top.slice(0, 3).map((item) => item.name).join(', '))} — mavi nöqtələr (simulyasiya).` : ''} Səma və işıq real günəş mövqeyinə görədir.`;
    } else if (step.kind === 'day') {
      api.state.showStandby = false;
      api.setViewMode('cutaway', { keepCamera: true });
      api.resetCamera();
      const info = api.people ? api.people.info : { scale: 1, figures: 0 };
      $('#tour-title').innerHTML = `${escapeHtml(formatHour(step.hourIndex))} · bina insanlarla doludur`;
      $('#tour-text').innerHTML = `Datadan <b>${formatNumber(people)} nəfər</b> — 3D-də <b>1 fiqur = ${info.scale} nəfər</b> (${info.figures} fiqur). Sayğac <b>${formatNumber(measured)} kVt·saat</b>${normal !== null ? `, ML modelinin normalı ${formatNumber(normal)}` : ''}${active.length ? `; aktiv israf: <b>${escapeHtml(active.join(', '))}</b>` : ''}.`;
    } else {
      api.state.showStandby = false;
      api.setViewMode('cutaway', { keepCamera: true });
      api.resetCamera();
      const modeledKw = computed && context ? computed.loads.filter((load) => load.powerSource !== 'city').reduce((sum, load) => sum + loadPower(load, context), 0) : null;
      const series = api.equipment ? api.equipment.modeledSeries() : null;
      const metrics = api.equipment && api.equipment.fresh().metrics;
      $('#tour-title').innerHTML = 'Model vs sayğac · cihazlardan hesablanan yük ölçülənlə müqayisə olunur';
      $('#tour-text').innerHTML = `${escapeHtml(formatHour(step.hourIndex))}: cihaz modeli <b>${modeledKw !== null ? formatNumber(modeledKw, 1) : '—'} kW</b>, sayğac <b>${formatNumber(measured, 1)} kW</b>${modeledKw !== null && measured > 0 ? ` (fərq ${formatNumber((modeledKw - measured) / measured * 100, 1)}%)` : ''}. Cihaz dəsti avadanlıq faylının qruplarına görə kalibrlənib (illik enerji fayla yaxındır)${metrics ? `; saat-saat dəqiqlik: CV(RMSE) ${formatNumber(metrics.cvrmse, 1)}%, NMBE ${formatNumber(metrics.nmbe, 1)}% — ${metrics.cvrmse <= 30 && Math.abs(metrics.nmbe) <= 10 ? 'ASHRAE G14 həddinə uyğundur' : 'G14 həddinə hələ çatmır, iş rejimləri yerində dəqiqləşdirilməlidir'}` : ''}. Bu, analiz mühərrikindən ayrı "Cihaz modeli dəqiqliyi"dir.`;
      void series;
    }
  }
  function loadPower(load, context) {
    const factor = api.equipmentFactor ? api.equipmentFactor(load, context) : null;
    return factor === null ? 0 : factor;
  }

  /* ---------- Səsli izah: hər addımın qısa mətni (speech-text.js), addım səs bitəndən sonra keçir ---------- */
  function stepSpeech(step) {
    const analysis = api.state.analysis;
    const summary = (analysis && analysis.summary) || {};
    const hourly = analysis && analysis.hourly;
    if (step.kind === 'intro') {
      if (!analysis) { return 'Bina modeli: otaqlar, avadanlıq və enerji axınları.'; }
      return openingSpeech({ buildingName: api.state.model.building.name, findingCount: summary.finding_count, totalKwh: summary.total_excess_kwh, totalAzn: summary.total_excess_azn, shownCount: steps.filter((item) => item.kind === 'finding').length });
    }
    if (step.kind === 'finding') { return findingSpeech(step.finding, analysis.tariff, step.index); }
    if ((step.kind === 'night' || step.kind === 'day') && hourly) {
      const hour = Number(String(hourly.timestamp[step.hourIndex]).slice(11, 13));
      const people = Math.round(Number(hourly.occupancy[step.hourIndex]) || 0);
      const measured = Number(hourly.actual[step.hourIndex]) || 0;
      const normal = hourly.prediction ? Number(hourly.prediction[step.hourIndex]) : null;
      /* Normal yalnız faktiki ondan yüksək olanda deyilir: təkrarlanan israfı ML "adi" sayır, gecə müqayisəsi çaşdırar */
      const above = normal !== null && measured > normal * 1.05;
      return step.kind === 'night'
        ? `Gecə, saat ${numberWords(hour)}. Binada cəmi ${numberWords(people)} nəfər var, amma sayğac ${spokenAmount(measured)} kilovat-saat göstərir${above ? `, normal ${spokenAmount(normal)} olmalı idi` : ''}.`
        : `Gündüz, saat ${numberWords(hour)}. Bina insanlarla doludur: ${numberWords(people)} nəfər. Sayğac ${spokenAmount(measured)} kilovat-saat göstərir${above ? `, normal ${spokenAmount(normal)} olmalı idi` : ''}.`;
    }
    if (step.kind === 'meter') { return 'Rəqəmsal əkizdəki cihazlardan hesablanan yük ölçülən sayğacla saat-saat müqayisə olunur.'; }
    if (step.kind === 'summary') {
      const share = Math.round((summary.alert_preventable_share || 0) * 100);
      return `Ümumi nəticə. İl ərzində ${spokenAmount(summary.total_excess_kwh)} kilovat-saat itki tapdıq, bu ${spokenAmount(summary.total_excess_azn)} manatdır. Tədbirlər görülsə, ${spokenAmount(summary.annual_saving_azn)} manat qənaət mümkündür. Canlı xəbərdarlıq bu itkinin ${numberWords(share)} faizinin qarşısını alardı.`;
    }
    return '';
  }
  function narrate(step) {
    const text = stepSpeech(step);
    narration = { state: 'done', estimateMs: 0, doneAt: performance.now() };
    if (!speech || !text) { return; }
    const mine = { state: 'speaking', estimateMs: estimateSpeechMs(text), doneAt: 0 };
    narration = mine;
    document.getElementById('twin').classList.add('is-speaking');
    speech.speak(text).then((result) => {
      if (narration !== mine) { return; }
      mine.state = 'done';
      mine.doneAt = result.spoken ? performance.now() : stepStart;
      document.getElementById('twin').classList.remove('is-speaking');
      if (!result.spoken && result.reason === 'no-voice') { $('#tour-voice-note').hidden = false; }
    });
  }
  function stepTotalMs(now) {
    if (narration.state === 'speaking') {
      if (now - stepStart > narration.estimateMs * 2 + 6000) { narration.state = 'done'; narration.doneAt = now; document.getElementById('twin').classList.remove('is-speaking'); }
      return Math.max(STEP_DURATION_MS, narration.estimateMs + GAP_AFTER_SPEECH_MS);
    }
    return Math.max(STEP_DURATION_MS, narration.doneAt - stepStart + GAP_AFTER_SPEECH_MS);
  }
  function updateVoiceButton() {
    const on = !speech || speech.enabled();
    $('#tour-voice').textContent = on ? '🔊 Səs' : '🔇 Səs';
    $('#tour-voice').setAttribute('aria-pressed', String(on));
  }

  function showStep(index) {
    stepIndex = Math.max(0, Math.min(index, steps.length - 1));
    stepStart = performance.now();
    paused = false;
    $('#tour-pause').textContent = '❚❚ Fasilə';
    const step = steps[stepIndex];
    api.stage.controls.autoRotate = false;
    if (leader) { leader.hide(); }
    if (speech) { speech.cancel(); }
    narrate(step);
    if (step.kind === 'summary') { showSummary(); return; }
    $('#summary-screen').hidden = true;
    $('#tour-card').hidden = false;
    const card = $('#tour-card');
    card.classList.remove('is-in'); void card.offsetWidth; card.classList.add('is-in');
    $('#tour-step').textContent = `${stepIndex + 1} / ${steps.length - 1} · ${step.step}`;
    $('#tour-title').innerHTML = step.title;
    $('#tour-text').innerHTML = step.text;
    if (step.kind === 'night' || step.kind === 'day' || step.kind === 'meter') {
      showMoment(step);
      setTimeout(() => { if (running && steps[stepIndex] === step) { api.stage.controls.autoRotate = true; api.stage.controls.autoRotateSpeed = 0.35; } }, 1900);
      return;
    }
    if (api.playback && api.state.hourMode) { api.playback.exitHourMode(); }
    api.state.showStandby = false;
    if (step.kind === 'intro') {
      api.state.liveActiveFindings = null;
      api.setNight(false);
      api.setPeriod('year', 0);
      api.clearSelection();
      api.setViewMode('exterior', { keepCamera: true });
      api.resetCamera();
      setTimeout(() => { if (running) { api.stage.controls.autoRotate = true; api.stage.controls.autoRotateSpeed = 0.6; } }, 1500);
      return;
    }
    const finding = step.finding;
    const isAfterHours = finding.category === 'after_hours' || finding.kind === 'recurring';
    /* Gecə israfı gecə görünüşündə daha aydındır: kimsə yoxdur, amma pəncərələr yanır */
    api.setNight(isAfterHours);
    if (finding.kind === 'recurring') { api.setPeriod('year', 0); } else { api.setCustomRange(finding.startDate, finding.endDate, finding.identifier); }
    /* Turda yalnız cari tapıntı yanır — diqqət dağılmasın */
    api.state.liveActiveFindings = new Set([finding.identifier]);
    api.refresh();
    api.setViewMode(isAfterHours ? 'exterior' : 'cutaway', { keepCamera: true });
    api.selectFinding(finding.identifier, { focus: !isAfterHours, cameraOptions: { elevation: 0.7, extraDistance: 4, duration: 1800 } });
    if (isAfterHours) { api.resetCamera(); }
    if (leader) { leader.show({ roomIds: api.roomsOfFinding(finding.identifier).map((room) => room.id), card: $('#tour-card'), delayMs: 1950 }); }
    setTimeout(() => { if (running && steps[stepIndex] === step) { api.stage.controls.autoRotate = true; api.stage.controls.autoRotateSpeed = 0.25; } }, 2600);
  }

  function showSummary() {
    $('#tour-card').hidden = true;
    const analysis = api.state.analysis;
    const summary = analysis ? analysis.summary : {};
    const machineLearning = analysis && analysis.machineLearning;
    const screen = $('#summary-screen');
    screen.innerHTML = `<div class="summary-inner">
      <div class="eyebrow">Ümumi nəticə</div>
      <h2>${escapeHtml(api.state.model.building.name)}: israfı tapdıq, səbəbini göstərdik, təkrarlanmasının qarşısını alırıq</h2>
      <div class="summary-numbers">
        <div class="summary-number danger"><strong>${formatNumber(summary.total_excess_kwh)}</strong><span>${summary.total_excess_uncertainty_kwh_95 ? '±' + formatNumber(summary.total_excess_uncertainty_kwh_95) + ' · ' : ''}kVt·saat itki, ${periodDuring(summary)} (${formatNumber((summary.excess_share_of_consumption || 0) * 100, 1)}% istehlak)</span></div>
        <div class="summary-number good"><strong>${formatNumber(summary.annual_saving_azn)} AZN</strong><span>qənaət (baza ssenarisi${savingPer(summary) === '/il' ? ', ildə' : ', data dövrü üzrə'}) · ${formatNumber(summary.annual_saving_kwh)} kVt·saat${summary.annual_saving_co2_tonnes != null ? ' · ' + formatNumber(summary.annual_saving_co2_tonnes, 1) + ' t CO₂' : ''}</span></div>
        <div class="summary-number"><strong>${formatNumber((summary.alert_preventable_share || 0) * 100)}%</strong><span>keçmiş itkinin qarşısını canlı xəbərdarlıq alardı (retrospektiv)</span></div>
      </div>
      <div class="ml-steps">
        <div class="ml-step"><b><span>1</span>Normalı öyrən</b><p>Hər saat üçün normal: eyni gün növü, saat və temperaturdakı israfsız günlərin medianı${summary.model_quality ? ` (proqnoz xətası WAPE ${formatNumber(summary.model_quality.clean_hours.wape_pct, 1)}%)` : ''}.</p></div>
        <div class="ml-step"><b><span>2</span>Sapmanı tap</b><p>Faktiki − normal. Günlərlə davam edən sapma israf dövrüdür; maşın öyrənməsi (${machineLearning ? escapeHtml(machineLearning.method.split(' ')[0]) : 'ML'}, Isolation Forest) ayrıca yoxlayır.</p></div>
        <div class="ml-step"><b><span>3</span>Səbəbi izah et</b><p>Temperatur və günün hissəsi ehtimal olunan avadanlığı göstərir. Bu fərziyyədir: tədbir kartındakı yoxlama ilə təsdiqlənməlidir.</p></div>
      </div>
      <button class="summary-close" id="summary-close">Bitir (Esc)</button></div>`;
    screen.hidden = false;
    screen.querySelector('#summary-close').addEventListener('click', stop);
  }

  function start() {
    if (running) { return; }
    api.stopPlayback();
    if (api.live.isOpen()) { api.live.close(); }
    savedState = { viewMode: api.state.viewMode, isNight: api.state.isNight, skyMode: api.state.skyMode, hourMode: api.state.hourMode, period: { ...api.state.period }, customRange: api.state.customRange };
    if (api.core && api.core.isActive()) { api.core.setMode('view'); }
    steps = buildSteps();
    running = true;
    /* Elektrik skeleti (göy xətlər) turda gizlənir — səhnə proyektorda sadə qalsın; sonda bərpa olunur */
    if (api.building && api.state.connectionsVisible) { api.building.setConnectionsVisible(false); }
    $('#tour-voice-note').hidden = true;
    updateVoiceButton();
    document.getElementById('twin').classList.add('presenting', 'show-timeline');
    /* Tam ekran yalnız təqdimatda; brauzer icazə verməsə tur adi pəncərədə davam edir */
    const root = document.documentElement;
    if (!document.fullscreenElement && root.requestFullscreen) { root.requestFullscreen().catch(() => {}); }
    showStep(0);
  }
  function stop() {
    running = false;
    narration = { state: 'idle', estimateMs: 0, doneAt: 0 };
    if (speech) { speech.cancel(); }
    if (leader) { leader.hide(); }
    document.getElementById('twin').classList.remove('is-speaking');
    if (api.building) { api.building.setConnectionsVisible(Boolean(api.state.connectionsVisible)); }
    if (document.fullscreenElement && document.exitFullscreen) { document.exitFullscreen().catch(() => {}); }
    $('#tour-card').hidden = true;
    $('#summary-screen').hidden = true;
    document.getElementById('twin').classList.remove('presenting', 'show-timeline');
    api.stage.controls.autoRotate = false;
    api.stage.controls.autoRotateSpeed = 0.45;
    api.state.liveActiveFindings = null;
    api.state.showStandby = false;
    if (api.playback && !savedState?.hourMode) { api.playback.exitHourMode(); }
    if (savedState) {
      if (api.playback && savedState.skyMode === 'auto') { api.playback.setSkyMode('auto'); } else { api.setNight(savedState.isNight); }
      if (savedState.customRange) { api.setCustomRange(savedState.customRange.start, savedState.customRange.end); } else { api.setPeriod(savedState.period.mode, savedState.period.index); }
      api.clearSelection();
      api.setViewMode(savedState.viewMode);
    }
  }
  function next() { if (running) { showStep(stepIndex + 1); } }
  function previous() { if (running) { showStep(stepIndex - 1); } }
  function togglePause() {
    if (!running) { return; }
    paused = !paused;
    if (paused) { pausedAt = performance.now(); if (speech) { speech.cancel(); } narration = { state: 'done', estimateMs: 0, doneAt: performance.now() }; } else { stepStart += performance.now() - pausedAt; narration.doneAt += performance.now() - pausedAt; }
    $('#tour-pause').textContent = paused ? '▶ Davam' : '❚❚ Fasilə';
  }
  function update(now) {
    if (running && leader) { leader.update(now); }
    if (!running || paused || stepIndex < 0 || steps[stepIndex].kind === 'summary') { return; }
    const progress = (now - stepStart) / stepTotalMs(now);
    $('#tour-progress-bar').style.width = Math.min(progress * 100, narration.state === 'speaking' ? 96 : 100) + '%';
    if (progress >= 1 && narration.state !== 'speaking') { next(); }
  }
  $('#tour-next').addEventListener('click', next);
  $('#tour-previous').addEventListener('click', previous);
  $('#tour-pause').addEventListener('click', togglePause);
  $('#tour-stop').addEventListener('click', stop);
  $('#tour-voice').addEventListener('click', () => {
    if (!speech) { return; }
    const on = !speech.enabled();
    api.saveSettings({ narration: on });
    updateVoiceButton();
    if (!on) { speech.cancel(); narration = { state: 'done', estimateMs: 0, doneAt: performance.now() }; document.getElementById('twin').classList.remove('is-speaking'); }
  });
  $('#presentation-exit').addEventListener('click', stop);
  /* Esc tam ekranı brauzer səviyyəsində bağlayır — bunu turun dayanması kimi qəbul edirik */
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && (running || !$('#summary-screen').hidden)) { stop(); } });
  return { start, stop, next, previous, togglePause, update, isRunning: () => running };
}

/* =========================================================
   CANLI XƏBƏRDARLIQ DEMOSU
   ========================================================= */
export function createLiveDemo(api) {
  const panel = $('#live-panel');
  const LIVE_CHART_HEIGHT = 140;
  const chart = $('#live-chart');
  let open = false;
  let playing = false;
  let cursor = 0;
  let cursorFloat = 0;
  let endIndex = 0;
  let alarmed = new Map();
  let lastFrame = 0;

  function hourly() { return api.state.analysis && api.state.analysis.hourly; }

  function preparePresets() {
    const select = $('#live-preset');
    select.innerHTML = '';
    const data = hourly();
    if (!data) { select.innerHTML = '<option value="">Saatlıq data yoxdur — analizi yenidən işə salın</option>'; return; }
    const findings = [...api.state.analysis.findings].filter((finding) => finding.kind !== 'recurring').sort((first, second) => second.excessKwh - first.excessKwh).slice(0, 4);
    for (const finding of findings) {
      const startDate = new Date(finding.startDate + 'T00:00:00Z');
      startDate.setUTCDate(startDate.getUTCDate() - 3);
      const startText = startDate.toISOString().slice(0, 10);
      const option = document.createElement('option');
      option.value = startText;
      option.textContent = `${finding.identifier}: ${categoryInfo(finding.category).short} (${formatRange(finding.startDate, finding.endDate)})`;
      select.appendChild(option);
    }
    const yearOption = document.createElement('option');
    yearOption.value = data.timestamp[0].slice(0, 10);
    yearOption.textContent = 'Bütün dövr, əvvəldən';
    select.appendChild(yearOption);
  }

  function reset() {
    const data = hourly();
    alarmed = new Map();
    $('#live-alerts').innerHTML = '';
    if (!data) { return; }
    const startDate = $('#live-preset').value || data.timestamp[0].slice(0, 10);
    cursor = Math.max(0, data.timestamp.findIndex((timestamp) => timestamp.startsWith(startDate)));
    cursorFloat = cursor;
    endIndex = data.timestamp.length - 1;
    api.state.liveActiveFindings = new Set();
    api.refresh();
    draw();
  }

  function openPanel() {
    if (api.tour.isRunning()) { api.tour.stop(); }
    api.stopPlayback();
    open = true;
    panel.hidden = false;
    $('#live-button').classList.add('on');
    document.getElementById('twin').classList.add('live-mode');
    if (!$('#live-preset').options.length) { preparePresets(); }
    reset();
    api.setViewMode('cutaway');
  }
  function close() {
    open = false;
    playing = false;
    panel.hidden = true;
    $('#live-button').classList.remove('on');
    $('#live-dot').classList.remove('on');
    document.getElementById('twin').classList.remove('live-mode');
    $('#live-play').textContent = '▶ Başlat';
    api.state.liveActiveFindings = null;
    api.refresh();
  }
  function togglePlay() {
    if (!hourly()) { return; }
    playing = !playing;
    if (playing && cursor >= endIndex) { reset(); }
    lastFrame = performance.now();
    $('#live-play').textContent = playing ? '❚❚ Dayandır' : '▶ Davam';
    $('#live-dot').classList.toggle('on', playing);
  }

  function findingForHour(index) {
    const data = hourly();
    const date = data.timestamp[index].slice(0, 10);
    const segment = data.segment ? data.segment[index] : null;
    return api.state.analysis.findings.find((finding) => finding.kind !== 'recurring' && finding.dates.includes(date) && (!segment || !finding.segments || finding.segments.length === 0 || finding.segments.includes(segment)));
  }

  function processHour(index) {
    const data = hourly();
    const timestamp = data.timestamp[index];
    const date = timestamp.slice(0, 10);
    /* Bitmiş israf dövrləri sönür */
    for (const [identifier, info] of alarmed) {
      const finding = api.findingById(identifier);
      if (finding && date > finding.endDate && info.active) {
        info.active = false;
        api.state.liveActiveFindings.delete(identifier);
        api.refresh();
        pushCard(`✓ ${identifier} normallaşdı`, `${timestamp}: istehlak yenidən proqnoz səviyyəsindədir.`, true);
      }
    }
    if (!data.alarm[index]) { return; }
    const finding = findingForHour(index);
    if (!finding || alarmed.has(finding.identifier)) { return; }
    alarmed.set(finding.identifier, { active: true, hour: index });
    api.state.liveActiveFindings.add(finding.identifier);
    api.refresh();
    const info = categoryInfo(finding.category);
    /* Son 24 saatın sapması */
    let excess = 0;
    let predicted = 0;
    for (let back = Math.max(0, index - 23); back <= index; back += 1) { excess += data.actual[back] - data.prediction[back]; predicted += data.prediction[back]; }
    const percent = predicted > 0 ? Math.round((excess / predicted) * 100) : 0;
    const dailyCost = Math.max(0, finding.excessKwh / Math.max(finding.dayCount, 1));
    pushCard(`⚠ ${timestamp} · ${info.zone}`, `Son 24 saatda istehlak ML proqnozundan ${percent > 0 ? '+' + percent : percent}% yüksəkdir. Ehtimal olunan səbəb: ${info.short.toLocaleLowerCase('az')}. Gecikmənin hər günü ≈ ${formatNumber(dailyCost)} kVt·saat (${formatNumber(dailyCost * api.state.analysis.tariff)} AZN). Tədbir: ${finding.measure.split(/[,;]/)[0]}.`);
    const rooms = api.roomsOfFinding(finding.identifier).map((room) => room.id);
    api.focusRooms(rooms, { elevation: 0.7, duration: 1400, extraDistance: 18 });
  }

  function pushCard(title, text, isRecovery) {
    const card = document.createElement('div');
    card.className = 'live-alert';
    if (isRecovery) { card.classList.add('is-recovery'); }
    card.innerHTML = `<b></b><span></span>`;
    card.querySelector('b').textContent = title;
    card.querySelector('span').textContent = text;
    $('#live-alerts').prepend(card);
  }

  function draw() {
    const data = hourly();
    const context = chart.getContext('2d');
    const width = chart.clientWidth;
    const height = LIVE_CHART_HEIGHT;
    const ratio = window.devicePixelRatio || 1;
    chart.width = Math.max(1, Math.round(width * ratio));
    chart.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (!data) { return; }
    const windowHours = 168;
    const startIndex = Math.max(0, cursor - windowHours + 1);
    const actual = data.actual.slice(startIndex, cursor + 1);
    const prediction = data.prediction.slice(startIndex, cursor + 1);
    const maximum = Math.max(...actual, ...prediction, 1) * 1.08;
    /* Açıq tema: rənglər theme.css --chart-* tokenlərindən; izah (legend) qrafikin altında HTML-dir (14 px) */
    const colors = chartColors();
    const alarmHeight = 6;
    const plotBottom = height - alarmHeight - 4;
    const plotTop = 6;
    const x = (index) => (index / (windowHours - 1)) * width;
    const y = (value) => plotBottom - (value / maximum) * (plotBottom - plotTop);
    const barWidth = Math.max(width / windowHours, 1.5);
    /* Zəif şəbəkə xətləri (slate-300) */
    context.strokeStyle = colors.grid;
    context.lineWidth = 1;
    for (const fraction of [0, 0.5, 1]) { const gridY = Math.round(plotBottom - fraction * (plotBottom - plotTop)) + 0.5; context.beginPath(); context.moveTo(0, gridY); context.lineTo(width, gridY); context.stroke(); }
    /* Sapma sahəsi: faktiki proqnozdan yuxarı olan hissə */
    context.fillStyle = colors.anomalyFill;
    for (let index = 0; index < actual.length; index += 1) {
      if (actual[index] > prediction[index]) { context.fillRect(x(index) - barWidth / 2, y(actual[index]), barWidth, y(prediction[index]) - y(actual[index])); }
    }
    /* Xəbərdarlıq saatları: altda 6 px danger-600 zolaq */
    context.fillStyle = colors.anomaly;
    for (let index = 0; index < actual.length; index += 1) { if (data.alarm[startIndex + index]) { context.fillRect(x(index) - barWidth / 2, height - alarmHeight, barWidth + 0.5, alarmHeight); } }
    function line(values, color, dash) {
      context.beginPath();
      context.strokeStyle = color;
      context.lineWidth = CHART_LINE_WIDTH;
      context.lineJoin = 'round';
      context.setLineDash(dash);
      values.forEach((value, index) => (index === 0 ? context.moveTo(x(index), y(value)) : context.lineTo(x(index), y(value))));
      context.stroke();
      context.setLineDash([]);
    }
    line(prediction, colors.forecast, CHART_DASH);
    line(actual, colors.actual, []);
    $('#live-clock').textContent = data.timestamp[cursor] + ' · ' + formatNumber(data.actual[cursor], 0) + ' kVt·saat (proqnoz ' + formatNumber(data.prediction[cursor], 0) + ')';
    const threshold = api.state.analysis.threshold || 10;
    const value = data.cusum[cursor] || 0;
    $('#cusum-fill').style.width = Math.min(100, (value / threshold) * 66) + '%';
    $('#cusum-threshold-mark').style.left = '66%';
    $('#cusum-value').textContent = formatNumber(value, 1) + ' / ' + formatNumber(threshold, 0);
  }

  function update(now) {
    if (!open || !playing) { return; }
    const delta = Math.min((now - lastFrame) / 1000, 0.25);
    lastFrame = now;
    const speed = Number($('#live-speed').value) || 6;
    cursorFloat += speed * delta;
    const target = Math.min(Math.floor(cursorFloat), endIndex);
    while (cursor < target) { cursor += 1; processHour(cursor); }
    if (cursor >= endIndex) { togglePlay(); }
    draw();
  }

  $('#live-play').addEventListener('click', togglePlay);
  $('#live-close').addEventListener('click', close);
  $('#live-preset').addEventListener('change', () => { playing = false; $('#live-play').textContent = '▶ Başlat'; $('#live-dot').classList.remove('on'); reset(); });
  return { toggle: () => (open ? close() : openPanel()), close, isOpen: () => open, update, preparePresets };
}
