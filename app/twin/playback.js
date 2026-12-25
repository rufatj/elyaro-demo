/* Playback (Mərhələ 5): il boyu saat-saat oynatma, real günəş mövqeyi ilə gecə/gündüz, işıq qrupları (cari kW, günlük kVt·saat,
   yandır/söndür), gecə gözləmə yükü və "what-if" ssenariləri. Rəsmi tapıntılara toxunmur — ssenarilər ayrıca işarələnir. */
import * as THREE from 'three';
import { solarPosition, sunTimes, formatClock } from './sun.js';
import { loadAtHour, hourlyModel, scheduleFactor } from './editor/loads.js';
import { escapeHtml, formatNumber } from './story.js';
import { saveModel } from './model.js';
import { chartColors, CHART_DASH } from '../chart-colors.js';

const $ = (selector) => document.querySelector(selector);
export const SPEEDS = [
  { value: 1, label: '1x (real vaxt)' }, { value: 10, label: '10x' }, { value: 60, label: '60x (1 dəq/san)' }, { value: 360, label: '360x' },
  { value: 1000, label: '1000x' }, { value: 3600, label: '1 saat/san' }, { value: 21600, label: '6 saat/san' }
];
export const LIGHT_GROUPS = [
  { id: 'rooms', name: 'Otaq işıqları' }, { id: 'corridors', name: 'Dəhliz və təxliyə işıqları' }, { id: 'facade', name: 'Fasad işıqları' },
  { id: 'entrance', name: 'Giriş işıqları' }, { id: 'street', name: 'Küçə fənərləri (bina şəbəkəsi)' }, { id: 'parking', name: 'Parkinq işıqları' }
];
const SCENARIOS = [
  { id: 'standby-off', name: 'Qeyri-iş saatlarında gözləmə yükünü söndür (ağıllı rozetka / avtomatik söndürmə)', description: '24/7 lazım olmayan cihazların gözləmə gücü insan olmayanda 0 götürülür' },
  { id: 'corridor-sensor', name: 'Dəhliz işığı hərəkət sensoru ilə', description: 'Dəhliz işıqları yalnız insan payı qədər yanır' },
  { id: 'night-office-lights', name: 'Ofis işıqları iş saatından sonra avtomatik sönür', description: 'Otaq işıqları insan payı 10%-dən az olanda sönür' }
];
const SEGMENT_FALLBACK = { 'iş saatları': 'working_hours' };

export function createPlayback(api) {
  const { state, stage, building } = api;
  state.hourMode = false;
  state.skyMode = 'auto';
  state.simHour = null;
  state.speed = 3600;
  state.lightGroupsOff = [];
  state.scenarios = new Set();
  state.freeDayMinute = 12 * 60;
  state.freeDayPlaying = false;
  state.exteriorSchedule = { enabled: true, onMinute: 18 * 60 + 30, offMinute: 6 * 60 + 30 };
  let lastIndex = -1;
  let lastNight = null;
  let lastFreeFrame = null;
  let lastFreeRenderBucket = -1;

  function hourly() { return state.analysis && state.analysis.hourly; }
  function contexts() { return api.equipment && api.equipment.fresh() ? api.equipment.fresh().contexts : null; }
  function indexCount() { const data = hourly(); return data ? data.timestamp.length : 0; }
  function stampAt(index) { const data = hourly(); return data ? String(data.timestamp[Math.max(0, Math.min(index, data.timestamp.length - 1))]) : null; }
  function formatStamp(stamp) { return stamp ? stamp.slice(8, 10) + '.' + stamp.slice(5, 7) + '.' + stamp.slice(0, 4) + ' ' + stamp.slice(11, 16) : '—'; }
  function location() { return state.model.site.location; }

  /* Saatda aktiv tapıntılar: tarix tapıntının günlərindədir və saatın seqmenti tapıntının seqmentindədir */
  function activeFindingsAt(index) {
    const data = hourly();
    const result = new Set();
    if (!data || !state.analysis) { return result; }
    const date = stampAt(index).slice(0, 10);
    const segment = data.segment ? data.segment[index] : null;
    for (const finding of state.analysis.findings) {
      if (!finding.dates || !finding.dates.includes(date)) { continue; }
      const segments = finding.segments && finding.segments.length ? finding.segments : [SEGMENT_FALLBACK[finding.dayPart]].filter(Boolean);
      if (!segment || !segments.length || segments.includes(segment) || finding.dayPart === 'bütün gün') { result.add(finding.identifier); }
    }
    return result;
  }

  /* ---------- Sim-vaxt → saat indeksi, tapıntılar, insanlar, işıqlar ---------- */
  function setHour(indexFloat, options = {}) {
    const count = indexCount();
    if (!count) { return; }
    state.simHour = Math.max(0, Math.min(count - 0.001, indexFloat));
    const index = Math.floor(state.simHour);
    state.playbackHour = index;
    if (index !== lastIndex || options.force) {
      lastIndex = index;
      if (state.hourMode) { state.liveActiveFindings = activeFindingsAt(index); }
      api.refresh();
      renderReadout();
      renderLightsPanel();
      if (state.mode === 'edit' && api.core) { api.core.renderProps(); }
      const slider = $('#timeline-slider');
      if (state.hourMode && slider) { slider.value = String(index); }
      const input = $('#hour-input');
      if (input && document.activeElement !== input) { const stamp = stampAt(index); input.value = stamp.slice(0, 10) + 'T' + stamp.slice(11, 16); }
    }
    applySky();
  }
  function applySky() {
    if (state.skyMode !== 'auto') { return; }
    const index = state.simHour === null ? (api.equipment ? api.equipment.currentHourIndex() : 0) : state.simHour;
    const stamp = stampAt(Math.floor(index));
    if (!stamp) { return; }
    const hourValue = Number(stamp.slice(11, 13)) + (index - Math.floor(index));
    const sun = solarPosition(stamp.slice(0, 10), hourValue, location());
    const result = stage.setSolar(sun.altitude, sun.azimuth, Number(location().northOffsetDegrees) || 0);
    state.sun = { ...sun, daylight: result.daylight };
    if (result.isNight !== lastNight) {
      lastNight = result.isNight;
      state.isNight = result.isNight;
      building.setNight(result.isNight);
      api.refresh();
      updateSkyButton();
    }
  }
  function setSkyMode(mode) {
    state.skyMode = mode;
    $('#sky-select').value = mode;
    lastNight = null;
    if (mode === 'auto') { applySky(); }
    else { api.setNightManual(mode === 'night'); }
    updateSkyButton();
  }
  function updateSkyButton() { $('#sky-select').title = state.skyMode === 'auto' ? 'Səma playback vaxtına görə: ' + (state.isNight ? 'gecə' : 'gündüz') : 'Əl ilə seçim'; }

  /* ---------- Saat rejimi (zaman sürgüsünün 4-cü rejimi) ---------- */
  function enterHourMode() {
    if (!hourly()) { $('#timeline-readout').innerHTML = '<b>Saatlıq data yoxdur</b><span>Playback üçün analiz nəticəsi lazımdır.</span>'; return false; }
    state.hourMode = true;
    document.getElementById('twin').classList.add('hour-mode');
    document.querySelectorAll('#period-switch button').forEach((button) => button.classList.toggle('on', button.dataset.period === 'hour'));
    $('#hour-controls').hidden = false;
    $('#lights-panel').hidden = false;
    const slider = $('#timeline-slider');
    slider.max = String(indexCount() - 1);
    slider.disabled = false;
    if (state.simHour === null) { setHour(api.equipment ? api.equipment.currentHourIndex() : 0, { force: true }); } else { setHour(state.simHour, { force: true }); }
    api.drawTimeline();
    return true;
  }
  function exitHourMode() {
    if (!state.hourMode) { return; }
    state.hourMode = false;
    stop();
    document.getElementById('twin').classList.remove('hour-mode');
    document.querySelectorAll('#period-switch button').forEach((button) => button.classList.toggle('on', button.dataset.period === state.period.mode && !state.customRange));
    const slider = $('#timeline-slider');
    if (slider) { slider.max = String(state.period.mode === 'month' ? 11 : state.period.mode === 'week' ? 52 : 0); slider.value = String(state.period.index || 0); slider.disabled = state.period.mode === 'year'; }
    const button = $('#play-button');
    if (button) { button.classList.remove('playing'); button.textContent = '▶'; }
    $('#hour-controls').hidden = true;
    $('#lights-panel').hidden = true;
    state.liveActiveFindings = null;
    building.setStandbyMarkers([]);
    api.refresh();
  }
  let playing = false;
  let lastFrame = null;
  function play() { if (!state.hourMode && !enterHourMode()) { return; } playing = true; lastFrame = null; updatePlayButton(); }
  function stop() { playing = false; updatePlayButton(); }
  function updatePlayButton() { const button = $('#play-button'); if (!state.hourMode) { return; } button.classList.toggle('playing', playing); button.textContent = playing ? '❚❚' : '▶'; }
  function update(now) {
    if (playing) {
      if (lastFrame !== null) {
        const deltaHours = (now - lastFrame) / 1000 * state.speed / 3600;
        const next = state.simHour + deltaHours;
        if (next >= indexCount() - 0.001) { setHour(indexCount() - 0.001); stop(); } else { setHour(next); }
      }
      lastFrame = now;
    } else if (state.skyMode === 'auto' && state.simHour === null && !update.initialized && hourly()) {
      update.initialized = true;
      applySky();
    }
    if (!hourly() && state.freeDayPlaying) {
      if (lastFreeFrame !== null) {
        state.freeDayMinute = (state.freeDayMinute + (now - lastFreeFrame) * 0.024) % 1440;
        applyFreeDay();
        const bucket = Math.floor(state.freeDayMinute / 5);
        if (bucket !== lastFreeRenderBucket) { lastFreeRenderBucket = bucket; syncManualLightsPanel(); }
      }
      lastFreeFrame = now;
    } else { lastFreeFrame = null; }
    standbyFrame();
  }

  function testDate() { return new Date().toISOString().slice(0, 10); }
  function minuteText(value) { const minute = Math.round(Number(value) || 0) % 1440; return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0'); }
  function timeMinute(value) { const parts = String(value || '00:00').split(':'); return Math.max(0, Math.min(1439, Number(parts[0]) * 60 + Number(parts[1]))); }
  function exteriorShouldBeOn(minute) {
    const schedule = state.exteriorSchedule;
    if (!schedule.enabled) { return true; }
    return schedule.onMinute > schedule.offMinute ? minute >= schedule.onMinute || minute < schedule.offMinute : minute >= schedule.onMinute && minute < schedule.offMinute;
  }
  function applyExteriorSchedule() {
    if (!state.exteriorSchedule.enabled) { return; }
    const on = exteriorShouldBeOn(state.freeDayMinute);
    const off = new Set(state.lightGroupsOff);
    for (const group of ['facade', 'entrance', 'street']) { if (on) { off.delete(group); } else { off.add(group); } }
    /* Sürgü hər kadrda çağırır: yalnız cədvəl vəziyyəti dəyişəndə işıqları yenilə */
    if (off.size === state.lightGroupsOff.length && state.lightGroupsOff.every((group) => off.has(group))) { return; }
    state.lightGroupsOff = [...off];
    building.setLightGroupsOff(state.lightGroupsOff);
  }
  function applyFreeDay() {
    state.skyMode = 'auto';
    $('#sky-select').value = 'auto';
    const hour = state.freeDayMinute / 60;
    const sun = solarPosition(testDate(), hour, location());
    const result = stage.setSolar(sun.altitude, sun.azimuth, Number(location().northOffsetDegrees) || 0);
    state.sun = { ...sun, daylight: result.daylight };
    /* Gecə/gündüz yalnız dəyişəndə binaya ötürülür (hər kadrda bütün otaq işıqlarını yenidən rəngləmək lazım deyil) */
    if (building.isNight !== result.isNight) { building.setNight(result.isNight); }
    state.isNight = result.isNight;
    applyExteriorSchedule();
    const slider = $('#free-day-slider'); if (slider) { slider.value = String(Math.round(state.freeDayMinute)); }
    const readout = $('#free-day-time'); if (readout) { readout.textContent = minuteText(state.freeDayMinute); }
  }

  /* ---------- Saat göstəricisi (zaman sürgüsünün sağı) ---------- */
  function renderReadout() {
    if (!state.hourMode) { return; }
    const data = hourly();
    const index = state.playbackHour;
    const stamp = stampAt(index);
    const measured = Number(data.actual[index]);
    const normal = data.prediction ? Number(data.prediction[index]) : null;
    const people = data.occupancy ? Number(data.occupancy[index]) : null;
    const active = [...(state.liveActiveFindings || [])];
    const sun = solarPosition(stamp.slice(0, 10), Number(stamp.slice(11, 13)) + 0.5, location());
    const times = sunTimes(stamp.slice(0, 10), location());
    $('#timeline-readout').innerHTML = `<b data-hour-stamp>${escapeHtml(formatStamp(stamp))}</b>
      <span class="hour-values"><span>Ölçülən <b data-measured>${formatNumber(measured)} kVt·saat</b></span>${normal !== null ? `<span>Normal <b>${formatNumber(normal)}</b></span>` : ''}
      <span>${formatNumber(Number(data.temperature[index]), 1)} °C</span>${people !== null ? `<span data-people>👥 ${formatNumber(people)}</span>` : ''}
      <span>☀ ${formatNumber(sun.altitude, 0)}° · ${formatClock(times.sunrise)}–${formatClock(times.sunset)}</span></span>
      ${active.length ? `<span class="waste">⚠ Aktiv anomaliya: ${escapeHtml(active.join(', '))}${normal !== null && measured > normal ? ' · +' + formatNumber(measured - normal) + ' kVt·saat' : ''}</span>` : '<span class="ok-hour">Anomaliya yoxdur</span>'}`;
  }

  /* ---------- İşıq qrupları, gözləmə yükü, ssenarilər (sol-aşağı panel) ---------- */
  function groupLoads(groupId) {
    const computed = api.equipment ? api.equipment.fresh() : null;
    if (!computed) { return []; }
    return computed.loads.filter((load) => load.spec.lightGroup === groupId && load.powerSource !== 'city');
  }
  function renderLightsPanel() {
    const body = $('#lights-body');
    if (!body) { return; }
    if (!state.hourMode) { renderManualLightsPanel(body); return; }
    const context = contexts() ? contexts().contexts[state.playbackHour] : null;
    if (!context) { body.innerHTML = '<p class="panel-hint">Data yoxdur.</p>'; return; }
    const dayIndexes = dayRange(state.playbackHour);
    const off = new Set(state.lightGroupsOff);
    const rows = LIGHT_GROUPS.map((group) => {
      const loads = groupLoads(group.id);
      if (!loads.length) { return ''; }
      const currentKw = loads.reduce((sum, load) => sum + (off.has(group.id) ? 0 : loadAtHour(load, context)), 0) / 1000;
      const dailyKwh = off.has(group.id) ? 0 : dayIndexes.reduce((sum, hourIndex) => sum + loads.reduce((inner, load) => inner + loadAtHour(load, contexts().contexts[hourIndex]), 0), 0) / 1000;
      return `<label class="light-row ${off.has(group.id) ? 'off' : ''}"><input type="checkbox" data-light-group="${group.id}" ${off.has(group.id) ? '' : 'checked'}>
        <span class="light-name">${escapeHtml(group.name)}</span><span class="light-now" data-light-now="${group.id}">${formatNumber(currentKw, 1)} kW</span><span class="light-day">${formatNumber(dailyKwh)} kVt·saat/gün</span></label>`;
    }).join('');
    const standby = standbySummary(context);
    body.innerHTML = `<div class="lights-head"><span>Qrup</span><span>İndi</span><span>Bu gün</span></div>${rows || '<p class="panel-hint">Modeldə işıq cihazı yoxdur.</p>'}
      <div class="standby-box ${standby.empty ? 'night' : ''}"><b>${state.isNight && standby.empty ? '🌙 Gecə gözləmə yükü (bina boşdur)' : standby.empty ? 'Boş binada (qeyri-iş saatı) işləyən yük' : 'Cari cihaz yükü'}</b>
        <span>Cihaz modeli: <b data-standby-model>${formatNumber(standby.modelKw, 1)} kW</b> · sayğac: <b>${formatNumber(standby.measuredKw, 1)} kW</b></span>
        <span>Ən böyükləri: ${escapeHtml(standby.top.map((item) => item.name + ' ' + formatNumber(item.kw, 1) + ' kW').join(', '))}</span>
        <label class="standby-toggle"><input type="checkbox" id="standby-markers" ${state.showStandby ? 'checked' : ''}> 3D-də işləyən cihazları mavi nöqtə ilə göstər (simulyasiya)</label></div>
      <details class="scenario-box" ${state.scenarios.size ? 'open' : ''}><summary>What-if ssenariləri (rəsmi tapıntı deyil)</summary>
        ${SCENARIOS.map((scenario) => `<label class="scenario-row" title="${escapeHtml(scenario.description)}"><input type="checkbox" data-scenario="${scenario.id}" ${state.scenarios.has(scenario.id) ? 'checked' : ''}> ${escapeHtml(scenario.name)}</label>`).join('')}
        <div id="scenario-result" class="scenario-result"></div></details>`;
    renderScenarioResult();
  }
  function renderManualLightsPanel(body) {
    const off = new Set(state.lightGroupsOff);
    const groupRows = LIGHT_GROUPS.map((group) => `<label class="light-row ${off.has(group.id) ? 'off' : ''}"><input type="checkbox" data-light-group="${group.id}" ${off.has(group.id) ? '' : 'checked'}><span class="light-name">${escapeHtml(group.name)}</span><span class="light-now">əl ilə</span><span class="light-day">test rejimi</span></label>`).join('');
    const roomRows = state.model.floors.flatMap((floor) => floor.rooms.map((room) => {
      const overridden = Object.prototype.hasOwnProperty.call(state.roomLightOverrides, room.id);
      const roomState = building.roomStates[room.id] || {};
      const roomGroup = room.typeId === 'corridor' ? 'corridors' : room.typeId === 'parking' ? 'parking' : 'rooms';
      const on = !off.has(roomGroup) && (overridden ? state.roomLightOverrides[room.id] : (roomState.lit || 0) > 0.05);
      return `<label class="light-row compact ${on ? '' : 'off'}"><input type="checkbox" data-room-light="${escapeHtml(room.id)}" ${on ? 'checked' : ''}><span class="light-name">${escapeHtml(room.name)}</span><span class="light-now">${escapeHtml(floor.shortName || floor.name)}</span><button type="button" class="light-auto" data-room-auto="${escapeHtml(room.id)}" ${overridden ? '' : 'disabled'}>Avto</button></label>`;
    })).join('');
    const lamps = (state.model.site.objects || []).filter((object) => object.type === 'streetLamp');
    const lampRows = lamps.map((lamp, index) => { const on = lamp.isOn !== false && !off.has('street'); return `<label class="light-row compact ${on ? '' : 'off'}"><input type="checkbox" data-site-light="${escapeHtml(lamp.id)}" ${on ? 'checked' : ''}><span class="light-name">Fənər ${index + 1}</span><span class="light-now ${lamp.powerSource === 'city' ? 'city-source' : ''}">${lamp.powerSource === 'city' ? 'Dövlət sayğacı' : 'Bina sayğacı'}</span><span class="light-day">${lamp.powerSource === 'city' ? 'ayrı xətt' : 'binaya daxildir'}</span></label>`; }).join('');
    const times = sunTimes(testDate(), location());
    body.innerHTML = `<div class="day-cycle-box"><div class="day-cycle-head"><b>Tam gün dövrü</b><button type="button" class="el-button el-button--secondary el-button--compact" id="free-day-play">${state.freeDayPlaying ? 'Pauza' : '▶ Günü oynat'}</button></div><div class="day-cycle-readout"><strong id="free-day-time">${minuteText(state.freeDayMinute)}</strong><span>Günəş doğur ${formatClock(times.sunrise)} · batır ${formatClock(times.sunset)}</span></div><input id="free-day-slider" type="range" min="0" max="1439" step="5" value="${Math.round(state.freeDayMinute)}"><div class="day-ticks"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div><label class="standby-toggle"><input type="checkbox" id="exterior-auto" ${state.exteriorSchedule.enabled ? 'checked' : ''}> Xarici işıqlar cədvəl üzrə</label><div class="field-row schedule-row"><label class="field">Yandır<input type="time" id="exterior-on" value="${minuteText(state.exteriorSchedule.onMinute)}"></label><label class="field">Söndür<input type="time" id="exterior-off" value="${minuteText(state.exteriorSchedule.offMinute)}"></label></div></div><p class="panel-hint">Sərbəst test rejimi. Vaxtı dəyişdikcə günəş, səma və işıqlar yenilənir.</p><div class="lights-head"><span>Qrup</span><span>Rejim</span><span>Status</span></div>${groupRows}<details open class="scenario-box"><summary>Otaqlar — fərdi idarəetmə</summary>${roomRows}</details><details open class="scenario-box"><summary>Həyət və xarici işıqlar</summary>${lampRows || '<p class="panel-hint">Fənər yoxdur.</p>'}</details>`;
  }
  function roomLightGroup(room) { return room.typeId === 'corridor' ? 'corridors' : room.typeId === 'parking' ? 'parking' : 'rooms'; }
  /* Paneli yenidən qurmadan vəziyyəti yeniləyir (klik başına ~130 sətri yenidən yaratmaq əvəzinə) */
  function syncManualLightsPanel() {
    const body = $('#lights-body');
    if (!body || state.hourMode || body.hidden) { return; }
    const off = new Set(state.lightGroupsOff);
    body.querySelectorAll('[data-light-group]').forEach((input) => { const on = !off.has(input.dataset.lightGroup); input.checked = on; input.closest('.light-row').classList.toggle('off', !on); });
    const rooms = new Map();
    for (const floor of state.model.floors) { for (const room of floor.rooms) { rooms.set(room.id, room); } }
    body.querySelectorAll('[data-room-light]').forEach((input) => {
      const room = rooms.get(input.dataset.roomLight);
      if (!room) { return; }
      const overridden = Object.prototype.hasOwnProperty.call(state.roomLightOverrides, room.id);
      const roomState = building.roomStates[room.id] || {};
      const on = !off.has(roomLightGroup(room)) && (overridden ? state.roomLightOverrides[room.id] : (roomState.lit || 0) > 0.05);
      input.checked = on;
      const row = input.closest('.light-row');
      row.classList.toggle('off', !on);
      const auto = row.querySelector('[data-room-auto]'); if (auto) { auto.disabled = !overridden; }
    });
    const lamps = new Map((state.model.site.objects || []).filter((object) => object.type === 'streetLamp').map((lamp) => [lamp.id, lamp]));
    body.querySelectorAll('[data-site-light]').forEach((input) => { const lamp = lamps.get(input.dataset.siteLight); const on = Boolean(lamp) && lamp.isOn !== false && !off.has('street'); input.checked = on; input.closest('.light-row').classList.toggle('off', !on); });
    const play = body.querySelector('#free-day-play'); if (play) { play.textContent = state.freeDayPlaying ? 'Pauza' : '▶ Günü oynat'; }
    const auto = body.querySelector('#exterior-auto'); if (auto) { auto.checked = state.exteriorSchedule.enabled; }
  }
  function refreshLightsPanelState() { if (state.hourMode) { renderLightsPanel(); } else { syncManualLightsPanel(); } }

  /* Bütün işıq dəyişiklikləri bir requestAnimationFrame-də birləşir: bir neçə klik / sürgü addımı = bir yenilənmə */
  const pendingLighting = { frame: 0, refresh: false, panel: false, save: false, status: '' };
  function scheduleLighting({ refresh = false, panel = true, save = false, status = '' } = {}) {
    pendingLighting.refresh = pendingLighting.refresh || refresh;
    pendingLighting.panel = pendingLighting.panel || panel;
    pendingLighting.save = pendingLighting.save || save;
    if (status) { pendingLighting.status = status; }
    if (!pendingLighting.frame) { pendingLighting.frame = requestAnimationFrame(flushLighting); }
  }
  function flushLighting() {
    const work = { ...pendingLighting };
    Object.assign(pendingLighting, { frame: 0, refresh: false, panel: false, save: false, status: '' });
    building.setLightGroupsOff(state.lightGroupsOff);
    if (work.refresh) { api.refresh(); }
    if (api.equipment) { api.equipment.fresh().modeled = null; }
    if (work.panel) { refreshLightsPanelState(); }
    if (state.mode === 'edit' && api.core) { api.core.renderProps(); }
    if (work.status && api.core) { api.core.setStatus(work.status); }
    if (work.save) { scheduleSave(); }
  }
  /* Modelin localStorage-a yazılması (böyük JSON) klikin yolundan çıxarılır */
  let saveHandle = 0;
  function scheduleSave() {
    if (saveHandle) { return; }
    const run = () => { saveHandle = 0; saveModel(state.model); };
    saveHandle = window.requestIdleCallback ? window.requestIdleCallback(run, { timeout: 1500 }) : setTimeout(run, 300);
  }
  /* Gün dövrü sürgüsü: input hadisələri kadr başına bir dəfə tətbiq olunur, panel 150 ms sakitlikdən sonra yenilənir */
  let freeDayFrame = 0;
  let pendingFreeDayMinute = 0;
  let freeDayPanelTimer = 0;
  function scheduleFreeDay(minute) {
    pendingFreeDayMinute = minute;
    if (!freeDayFrame) { freeDayFrame = requestAnimationFrame(() => { freeDayFrame = 0; state.freeDayMinute = pendingFreeDayMinute; applyFreeDay(); }); }
    clearTimeout(freeDayPanelTimer);
    freeDayPanelTimer = setTimeout(syncManualLightsPanel, 150);
  }
  function installLightsPanelEvents() {
    const body = $('#lights-body');
    if (!body || body.dataset.delegated) { return; }
    body.dataset.delegated = '1';
    body.addEventListener('input', (event) => { if (event.target.id === 'free-day-slider') { scheduleFreeDay(Number(event.target.value)); } });
    body.addEventListener('change', (event) => {
      const target = event.target;
      if (target.dataset.lightGroup) { toggleGroup(target.dataset.lightGroup, target.checked); return; }
      if (target.dataset.roomLight) { state.roomLightOverrides[target.dataset.roomLight] = target.checked; scheduleLighting({ refresh: true }); return; }
      if (target.dataset.siteLight) {
        const lamp = state.model.site.objects.find((object) => object.id === target.dataset.siteLight);
        if (!lamp) { return; }
        lamp.isOn = target.checked;
        if (target.checked) { const groups = new Set(state.lightGroupsOff); groups.delete('street'); state.lightGroupsOff = [...groups]; }
        state.exteriorSchedule.enabled = false;
        scheduleLighting({ save: true });
        return;
      }
      if (target.dataset.scenario) { if (target.checked) { state.scenarios.add(target.dataset.scenario); } else { state.scenarios.delete(target.dataset.scenario); } renderScenarioResult(); return; }
      if (target.id === 'standby-markers') { state.showStandby = target.checked; standbyMarkersDirty = true; return; }
      if (target.id === 'exterior-auto') { state.exteriorSchedule.enabled = target.checked; applyFreeDay(); syncManualLightsPanel(); return; }
      if (target.id === 'exterior-on') { state.exteriorSchedule.onMinute = timeMinute(target.value); applyFreeDay(); syncManualLightsPanel(); return; }
      if (target.id === 'exterior-off') { state.exteriorSchedule.offMinute = timeMinute(target.value); applyFreeDay(); syncManualLightsPanel(); }
    });
    body.addEventListener('click', (event) => {
      const auto = event.target.closest('[data-room-auto]');
      if (auto) { event.preventDefault(); delete state.roomLightOverrides[auto.dataset.roomAuto]; scheduleLighting({ refresh: true }); return; }
      if (event.target.closest('#free-day-play')) { state.freeDayPlaying = !state.freeDayPlaying; syncManualLightsPanel(); }
    });
  }
  function dayRange(index) {
    const date = stampAt(index).slice(0, 10);
    const result = [];
    for (let hourIndex = Math.max(0, index - 24); hourIndex < Math.min(indexCount(), index + 24); hourIndex += 1) { if (stampAt(hourIndex).slice(0, 10) === date) { result.push(hourIndex); } }
    return result;
  }
  function toggleGroup(groupId, on) {
    const off = new Set(state.lightGroupsOff);
    if (on) { off.delete(groupId); } else { off.add(groupId); }
    state.lightGroupsOff = [...off];
    if (['facade', 'entrance', 'street'].includes(groupId)) { state.exteriorSchedule.enabled = false; }
    const roomGroup = ['rooms', 'corridors', 'parking'].includes(groupId);
    if (roomGroup) {
      for (const floor of state.model.floors) {
        for (const room of floor.rooms) { if (roomLightGroup(room) === groupId) { state.roomLightOverrides[room.id] = on; } }
      }
    }
    scheduleLighting({ refresh: roomGroup, status: (on ? 'Yandırıldı: ' : 'Söndürüldü: ') + LIGHT_GROUPS.find((group) => group.id === groupId).name + ' — cəmə təsir "Model vs sayğac"-da görünür (ssenari)' });
  }
  function setAllLights(on) {
    state.exteriorSchedule.enabled = false;
    state.lightGroupsOff = on ? [] : LIGHT_GROUPS.map((group) => group.id);
    for (const floor of state.model.floors) {
      for (const room of floor.rooms) { state.roomLightOverrides[room.id] = on; }
    }
    for (const object of state.model.site.objects || []) {
      if (object.type === 'streetLamp') { object.isOn = on; }
    }
    /* Bir batch: işıq qrupları, otaq parıltıları (instance rəngi), panel və yaddaş — bir kadrda, model yenidən qurulmur */
    scheduleLighting({ refresh: true, save: true, status: on ? 'Bütün işıqlar yandırıldı' : 'Bütün işıqlar söndürüldü' });
  }
  /* Boş binada (insan payı < 5%) işləyən yük: hansı cihazlar gecə də enerji çəkir */
  function standbySummary(context) {
    const computed = api.equipment.fresh();
    const items = computed.loads.filter((load) => load.powerSource !== 'city').map((load) => ({ load, name: load.device.name, kw: loadAtHour(load, context, { lightsOff: new Set(state.lightGroupsOff) }) / 1000 })).filter((item) => item.kw > 0.01);
    items.sort((first, second) => second.kw - first.kw);
    return { empty: context.occupancyFraction < 0.05, modelKw: items.reduce((sum, item) => sum + item.kw, 0), measuredKw: Number(hourly().actual[state.playbackHour]), top: items.slice(0, 4), items };
  }
  let standbyMarkersDirty = true;
  let standbyKey = '';
  function standbyFrame() {
    if (!state.hourMode || !state.showStandby) { if (standbyKey !== 'off') { standbyKey = 'off'; building.setStandbyMarkers([]); } return; }
    const key = state.playbackHour + '|' + state.viewMode + '|' + state.selectedFloorIndex;
    if (key === standbyKey && !standbyMarkersDirty) { return; }
    standbyKey = key;
    standbyMarkersDirty = false;
    const context = contexts().contexts[state.playbackHour];
    const summary = standbySummary(context);
    const ids = new Set(summary.items.filter((item) => item.kw > 0.05).map((item) => item.load.device.id));
    const points = [];
    for (const entry of building.deviceEntries.values()) {
      if (!ids.has(entry.device.id)) { continue; }
      const floorEntry = building.floors[entry.floorIndex];
      if (!floorEntry || !floorEntry.group.visible || floorEntry.liftAway) { continue; }
      for (const position of entry.positions.slice(0, 12)) { points.push(new THREE.Vector3(position.x, floorEntry.currentY + position.y + 0.6, position.z)); }
    }
    building.setStandbyMarkers(points);
  }
  /* What-if: illik model enerjisi baza ilə müqayisə (kVt·saat, AZN, t CO₂) */
  function renderScenarioResult() {
    const target = $('#scenario-result');
    if (!target) { return; }
    if (!state.scenarios.size) { target.innerHTML = '<span class="panel-hint">Ssenari seçin — illik təsir cihaz modeli ilə hesablanır.</span>'; return; }
    const computed = api.equipment.fresh();
    const base = hourlyModel(computed.loads, computed.contexts);
    const factorFor = (load, factor, context) => {
      let adjusted = factor;
      if (state.scenarios.has('corridor-sensor') && load.spec.lightGroup === 'corridors') { adjusted = Math.min(adjusted, context.occupancyFraction); }
      if (state.scenarios.has('night-office-lights') && load.spec.lightGroup === 'rooms' && context.occupancyFraction < 0.1) { adjusted = 0; }
      return adjusted;
    };
    const scenarioLoads = computed.loads.map((load) => (state.scenarios.has('standby-off') && load.spec.schedule !== 'always' && load.spec.standbyW > 0
      ? { ...load, spec: { ...load.spec, standbyW: 0 } } : load));
    const modeled = hourlyModel(scenarioLoads, computed.contexts, { factorFor });
    const savedKwh = base.reduce((sum, value, index) => sum + value - modeled[index], 0);
    const summary = state.analysis.summary || {};
    const tariff = state.analysis.tariff || 0.125;
    const co2 = summary.co2_kg_per_kwh || null;
    target.innerHTML = `<b data-scenario-saving>${formatNumber(savedKwh)} kVt·saat/il</b> · ${formatNumber(savedKwh * tariff)} AZN/il${co2 ? ' · ' + formatNumber(savedKwh * co2 / 1000, 1) + ' t CO₂' : ''}
      <span class="panel-hint">Cihaz modeli ilə təxmin (tarif ${formatNumber(tariff, 3)} AZN/kVt·saat${co2 ? ', CO₂ ' + formatNumber(co2, 4) + ' kq/kVt·saat' : ''}). Rəsmi tapıntılar və qənaət cədvəli dəyişmir.</span>`;
  }

  /* ---------- UI ---------- */
  function installUi() {
    const speed = $('#speed-select');
    speed.innerHTML = SPEEDS.map((item) => `<option value="${item.value}" ${item.value === state.speed ? 'selected' : ''}>${item.label}</option>`).join('');
    speed.addEventListener('change', () => { state.speed = Number(speed.value); });
    $('#hour-input').addEventListener('change', (event) => jumpTo(event.target.value));
    $('#sky-select').addEventListener('change', (event) => setSkyMode(event.target.value));
    $('#lights-close').addEventListener('click', () => { $('#lights-panel').hidden = true; });
    $('#all-lights-on').addEventListener('click', () => setAllLights(true));
    $('#all-lights-off').addEventListener('click', () => setAllLights(false));
    installLightsPanelEvents();
  }
  function toggleLightsPanel() {
    const panel = $('#lights-panel');
    panel.hidden = !panel.hidden;
    if (!panel.hidden) { renderLightsPanel(); }
  }
  /* "2025-07-05T02:00" → saat indeksi */
  function jumpTo(value) {
    const data = hourly();
    if (!data || !value) { return false; }
    const wanted = value.replace('T', ' ').slice(0, 13);
    const index = data.timestamp.findIndex((stamp) => String(stamp).slice(0, 13) === wanted);
    if (index < 0) { return false; }
    if (!state.hourMode) { enterHourMode(); }
    setHour(index + 0.0, { force: true });
    return true;
  }
  /* Kiçik qrafik: seçilmiş saat ətrafında ±3,5 gün ölçülən və normal, cari an xətti */
  function drawHourChart(context, width, height) {
    const data = hourly();
    if (!data) { return; }
    const center = state.playbackHour;
    const span = 84;
    const start = Math.max(0, center - span);
    const end = Math.min(data.timestamp.length - 1, center + span);
    const values = [];
    for (let index = start; index <= end; index += 1) { values.push(Number(data.actual[index]), data.prediction ? Number(data.prediction[index]) : 0); }
    const maximum = Math.max(...values, 1);
    const xAt = (index) => ((index - start) / Math.max(end - start, 1)) * width;
    const yAt = (value) => height - 4 - (value / maximum) * (height - 10);
    const colors = chartColors();
    /* Anomaliya saatları: açıq qırmızı fon + yuxarıda 4 px danger-600 işarə */
    for (let index = start; index <= end; index += 1) {
      if (activeFindingsAt(index).size) {
        const barX = xAt(index) - 0.5; const barWidth = Math.max(width / (end - start), 1) + 0.5;
        context.fillStyle = colors.anomalyBand; context.fillRect(barX, 0, barWidth, height);
        context.fillStyle = colors.anomaly; context.fillRect(barX, 0, barWidth, 4);
      }
    }
    const line = (series, color, dash) => {
      context.beginPath();
      context.setLineDash(dash || []);
      for (let index = start; index <= end; index += 1) { const x = xAt(index); const y = yAt(Number(series[index])); if (index === start) { context.moveTo(x, y); } else { context.lineTo(x, y); } }
      context.strokeStyle = color; context.lineWidth = 2; context.lineJoin = 'round'; context.stroke(); context.setLineDash([]);
    };
    if (data.prediction) { line(data.prediction, colors.forecast, CHART_DASH); }
    line(data.actual, colors.actual);
    const x = xAt(center);
    context.fillStyle = colors.actual;
    context.fillRect(x - 1, 0, 2, height);
    context.beginPath(); context.arc(x, yAt(Number(data.actual[center])), 4, 0, Math.PI * 2); context.fill();
  }
  function hourMonthsLabels() {
    const data = hourly();
    if (!data) { return ''; }
    const center = state.playbackHour;
    const labels = [];
    for (const offset of [-84, -42, 0, 42, 84]) { const index = Math.max(0, Math.min(data.timestamp.length - 1, center + offset)); const stamp = stampAt(index); labels.push(`<span>${escapeHtml(stamp.slice(8, 10) + '.' + stamp.slice(5, 7) + ' ' + stamp.slice(11, 16))}</span>`); }
    return labels.join('');
  }

  installUi();
  return {
    update, enterHourMode, exitHourMode, play, stop, setHour, jumpTo, setSkyMode, toggleGroup, activeFindingsAt, drawHourChart, hourMonthsLabels,
    isPlaying: () => playing, renderLightsPanel, toggleLightsPanel, standbySummary, applySky
  };
}
