/* 3D rəqəmsal əkiz: tətbiqin əsas məntiqi — vəziyyət, görünüşlər, seçim, zaman sürgüsü, anomaliya siyahısı, panellər, qısayollar. */
import { actionCardHtml, bindActionCard } from '../action-card.js';
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Stage } from './stage.js';
import { BuildingView } from './building.js';
import {
  createSampleModel, loadBuildingLayout, LAYOUT_MODE, FLOOR_ROLE_NAMES, loadStoredModel, saveModel, normalizeModel, isValidModel, buildModelFromAnalysis, createAnalysisContext,
  defaultBuildingParameters, ZONE_BY_CATEGORY, VISUAL_STYLES, ANALYSIS_STORAGE_KEY, createId, createRoom, createDevice
} from './model.js';
import { formatNumber, formatDate, formatRange, escapeHtml, categoryInfo, agreementBadge, storyHtml, modelBadgeHtml, MONTH_SHORT, savingPer } from './story.js';
import { createTour, createLiveDemo } from './presentation.js';
import { createIntro } from './intro.js';
import { createLeaderLine } from './leader-line.js';
import { createSpeechClient } from '../narrator.js';
import { createEditor } from './editor.js';
import { createEditorCore } from './editor/core.js';
import { createBuildingTools } from './editor/building-tools.js';
import { createEquipment } from './editor/equipment.js';
import { PeopleLayer } from './people.js';
import { createPlayback } from './playback.js';
import { createUiShell } from './ui-shell.js';
import { createImportUi } from './importers/import-ui.js';
import { loadAtHour } from './editor/loads.js';
import { loadSettings, saveSettings, onSettingsChange, applyDocumentClasses, applyPreset, renderSettingsPanel } from '../settings.js';
import { chartColors } from '../chart-colors.js';

/* Redaktor genişləndirmələrini birləşdirir: adapterlər birləşir, siyahı qaytaran funksiyalar toplanır, ilk "true" qaytaran işləyici qalib gəlir */
function mergeExtensions(...parts) {
  const merged = { adapters: {} };
  const listFunctions = ['treeRoots', 'addMenuSections', 'pickMeshes'];
  const firstTrue = ['handleToolClick', 'handleToolHover', 'handleKey', 'handleEscape'];
  const sequential = ['onToolChange', 'revealInTree', 'renderTotals', 'renderSiteExtra'];
  for (const part of parts) {
    Object.assign(merged.adapters, part.adapters || {});
    for (const [key, value] of Object.entries(part)) {
      if (key === 'adapters' || typeof value !== 'function') { continue; }
      if (!merged[key]) { merged[key] = value; continue; }
      const previous = merged[key];
      if (listFunctions.includes(key)) { merged[key] = (...args) => [...previous(...args), ...value(...args)]; }
      else if (firstTrue.includes(key)) { merged[key] = (...args) => previous(...args) || value(...args); }
      else if (sequential.includes(key)) { merged[key] = (...args) => { previous(...args); value(...args); }; }
      else { merged[key] = value; }
    }
  }
  return merged;
}

const $ = (selector) => document.querySelector(selector);
const twinElement = $('#twin');
const isEmbedded = window.parent && window.parent !== window;

/* ---------- Vəziyyət ---------- */
const state = {
  model: null,
  analysis: null,
  categories: null,
  parameters: defaultBuildingParameters(),
  viewMode: 'exterior',
  explode: 7,
  selectedFloorIndex: -1,
  selectedRoomId: null,
  selectedFindingId: null,
  hoveredRoomId: null,
  isNight: false,
  colorMode: 'anomaly',
  period: { mode: 'year', index: 0 },
  customRange: null,
  liveActiveFindings: null,
  playing: false,
  autoRotate: false,
  roomLightOverrides: {},
  connectionsVisible: false
};

const stage = new Stage($('#stage-host'));
const building = new BuildingView(stage.scene);
const people = new PeopleLayer(stage.scene);
const api = {};

/* ---------- Model və analiz ---------- */
function persistAnalysis(context) {
  try {
    const compact = { ...context, hourly: null };
    localStorage.setItem(ANALYSIS_STORAGE_KEY, JSON.stringify(compact));
  } catch (error) { /* yaddaş dolu ola bilər — keç */ }
}
function loadStoredAnalysis() {
  try { const saved = localStorage.getItem(ANALYSIS_STORAGE_KEY); return saved ? JSON.parse(saved) : null; } catch (error) { return null; }
}

/* PERF-3: şeyderləri bina qurulan kimi əvvəlcədən kompilyasiya et (3D tab gizli olanda da). renderer.compile
   KHR_parallel_shader_compile ilə GPU-da paralel işləyir, nəticə ilk kadrda hazır olur. Əvvəl 3D tab ilk dəfə açılanda
   27–65 proqram sinxron kompilyasiya olunurdu: Intel Iris Xe-də 4,7–10,9 s donma (indi ~0,5 s).
   compileAsync istifadə edilmir: r160-da bina onun yoxlaması bitməmiş yenidən qurulanda TypeError atır. */
let shaderWarmTimer = null;
function warmShaders() {
  clearTimeout(shaderWarmTimer);
  shaderWarmTimer = setTimeout(() => {
    try { stage.renderer.compile(stage.scene, stage.camera); } catch (error) { /* yalnız optimallaşdırmadır, xəta işi dayandırmır */ }
  }, 50);
}
function setModel(model, options = {}) {
  state.model = normalizeModel(model);
  state.selectedRoomId = null;
  if (!options.fromHistory) { state.selectedFloorIndex = -1; }
  building.build(state.model);
  warmShaders();
  const networkButton = $('#network-button');
  if (networkButton) {
    networkButton.dataset.connections = formatNumber(building.connectionSegmentCount || 0);
    networkButton.title = 'Elektrik skeleti · ' + formatNumber(building.connectionSegmentCount || 0) + ' daxili bağlantı';
  }
  const dimensions = building.dimensions();
  stage.fitShadowToBuilding(dimensions.width, dimensions.depth, building.totalHeight());
  saveModel(state.model);
  $('#building-title').textContent = state.model.building.name || 'Bina';
  renderFloorPicker();
  refresh();
  if (!options.keepCamera) { resetCamera(true); }
  if (api.core) { api.core.onModelReplaced(options); }
}

/* Təmiz görünüş: xarici fasad, elektrik skeleti bağlı. Açılışda, yeni data gələndə və giriş bitəndə; lazım olanı istifadəçi özü açır. */
function showCleanExterior(options) {
  state.connectionsVisible = false;
  building.setConnectionsVisible(false);
  $('#network-button').classList.remove('on');
  setViewMode('exterior', options);
}
api.showCleanExterior = showCleanExterior;

function applyAnalysis(result, categories, parameters, rebuild) {
  state.analysis = createAnalysisContext(result);
  state.categories = categories || state.categories;
  if (parameters) { state.parameters = { ...state.parameters, ...parameters }; }
  persistAnalysis(state.analysis);
  if (rebuild || !state.model || state.model.source !== 'analysis') {
    setModel(buildModelFromAnalysis(state.analysis, state.parameters, state.categories));
    /* Avadanlıq faylı varsa: qrupların illik enerjisinə görə kalibrlənmiş "təxmini nümunə dəsti" yerləşdirilir */
    /* Layout modelində cihazlar artıq layout faylındadır — kalibrlənmiş dəst əlavə edilmir (ikiqat sayılmasın) */
    if (api.equipment && !state.model.layoutId && state.analysis.equipment && state.analysis.equipment.length) {
      api.equipment.placeFromEquipmentFile({ silent: true }).then((calibration) => { if (calibration) { setModel(state.model, { keepCamera: true }); } });
    }
    showCleanExterior();
  } else { refresh(); }
  renderKpis();
  renderAnomalyList();
  setupTimeline();
  api.live.preparePresets();
}

/* ---------- Dövr (zaman sürgüsü) ---------- */
function allDates() {
  if (state.analysis && state.analysis.daily) { return state.analysis.daily.date; }
  const dates = [];
  const start = new Date(Date.UTC(2025, 0, 1));
  for (let dayIndex = 0; dayIndex < 365; dayIndex += 1) { dates.push(new Date(start.getTime() + dayIndex * 86400000).toISOString().slice(0, 10)); }
  return dates;
}
function periodRange() {
  if (state.customRange) { return state.customRange; }
  const dates = allDates();
  const first = dates[0];
  const last = dates[dates.length - 1];
  const year = first.slice(0, 4);
  if (state.period.mode === 'month') {
    const month = state.period.index + 1;
    const monthText = String(month).padStart(2, '0');
    const monthDates = dates.filter((date) => date.slice(5, 7) === monthText);
    return { start: monthDates[0] || first, end: monthDates[monthDates.length - 1] || last, label: capitalize(formatDate(monthDates[0] || first).split(' ')[1]) + ' ' + year };
  }
  if (state.period.mode === 'week') {
    const startIndex = Math.min(state.period.index * 7, dates.length - 1);
    const endIndex = Math.min(startIndex + 6, dates.length - 1);
    return { start: dates[startIndex], end: dates[endIndex], label: (state.period.index + 1) + '-ci həftə · ' + formatRange(dates[startIndex], dates[endIndex]) };
  }
  const lastYear = last.slice(0, 4);
  return { start: first, end: last, label: dates.length >= 330 && dates.length <= 400 ? 'Bütün il · ' + year : 'Bütün dövr · ' + (year === lastYear ? year : year + '–' + lastYear) };
}
function capitalize(text) { return text ? text.charAt(0).toLocaleUpperCase('az') + text.slice(1) : text; }

function findingWasteInRange(finding, range) {
  if (!finding.dates || finding.dates.length === 0) { return finding.excessKwh; }
  const inside = finding.dates.filter((date) => date >= range.start && date <= range.end).length;
  return finding.excessKwh * inside / finding.dates.length;
}
function findingById(identifier) { return state.analysis ? state.analysis.findings.find((finding) => finding.identifier === identifier) : null; }

function roomsOfFinding(identifier) {
  const result = [];
  for (const floor of state.model.floors) {
    for (const room of floor.rooms) { if ((room.findingIds || []).includes(identifier)) { result.push(room); } }
  }
  return result;
}

/* ---------- Otaq vəziyyətləri (anomaliya + işıq) ---------- */
const OCCUPIED_TYPES = new Set(['open-office', 'cabinet', 'meeting', 'lobby', 'canteen', 'security']);
const OFF_HOURS_PARTS = new Set(['gecə', 'qeyri-iş günü', 'bütün gün', 'axşam', 'səhər tezdən']);

function computeRoomStates() {
  const range = periodRange();
  const states = {};
  const findingWaste = {};
  if (state.analysis) {
    for (const finding of state.analysis.findings) {
      const active = state.liveActiveFindings ? state.liveActiveFindings.has(finding.identifier) : findingWasteInRange(finding, range) > 0.5;
      findingWaste[finding.identifier] = active ? (state.liveActiveFindings ? finding.excessKwh : findingWasteInRange(finding, range)) : 0;
    }
  }
  const labelOwner = {};
  const maximumWaste = Math.max(1, ...Object.values(findingWaste));
  /* Dərəcə: tapıntının bir otağa düşən itkisi (sıxlıq). Ən böyük 2–3 tapıntı "əsas" (parlaq sarı nəbz), qalanlar solğun sarı.
     6 mərtəbəyə paylanan israf hər mərtəbədə kiçik görünür — bütün bina eyni rəngə boyanmır. */
  const majorFindings = new Set();
  if (state.model) {
    const densities = Object.entries(findingWaste).filter(([, waste]) => waste > 0.5).map(([identifier, waste]) => [identifier, waste / Math.max(1, roomsOfFinding(identifier).length)]);
    densities.sort((first, second) => second[1] - first[1]);
    const topDensity = densities.length ? densities[0][1] : 0;
    densities.slice(0, 3).forEach(([identifier, density], index) => { if (index === 0 || density >= topDensity * 0.3) { majorFindings.add(identifier); } });
  }
  for (const floor of state.model.floors) {
    for (const room of floor.rooms) {
      const ids = room.findingIds || [];
      const activeIds = ids.filter((identifier) => findingWaste[identifier] > 0);
      const roomShare = room.zoneShare || 1;
      const waste = activeIds.reduce((sum, identifier) => sum + findingWaste[identifier], 0);
      const active = state.colorMode === 'anomaly' && activeIds.length > 0;
      const topFinding = activeIds.map(findingById).filter(Boolean).sort((first, second) => findingWaste[second.identifier] - findingWaste[first.identifier])[0];
      const layout = topFinding ? (ZONE_BY_CATEGORY[topFinding.category] || ZONE_BY_CATEGORY.unknown) : null;
      const offHours = activeIds.some((identifier) => { const finding = findingById(identifier); return finding && OFF_HOURS_PARTS.has(finding.dayPart); });
      let lit;
      const hourContext = state.hourMode && api.equipment ? (api.equipment.fresh().contexts || { contexts: [] }).contexts[state.playbackHour] : null;
      if (hourContext) {
        /* Saat rejimi: işıq insan payına görə; gecə anomaliyası (işıq/isitmə) aktivdirsə otaq tam yanır */
        const occupancy = hourContext.occupancyFraction;
        lit = OCCUPIED_TYPES.has(room.typeId) ? (occupancy > 0.08 ? 0.55 + 0.45 * Math.min(1, occupancy / 0.8) : 0) : room.typeId === 'corridor' ? (occupancy > 0.05 ? 0.4 : 0.08) : room.typeId === 'parking' ? 0.6 : 0.15;
        if (room.typeId === 'security') { lit = 0.6; }
        if (room.typeId === 'lobby') { lit = Math.max(lit, 0.25); }
        if (active && (layout && (layout.effect === 'light' || layout.effect === 'heating')) && occupancy < 0.1) { lit = 1; }
      } else if (state.isNight) {
        lit = 0;
        if (room.typeId === 'security') { lit = 0.5; }
        if (room.typeId === 'lobby') { lit = 0.2; }
        if (active && offHours && (layout && (layout.effect === 'light' || layout.effect === 'heating'))) { lit = 1; }
      } else {
        lit = OCCUPIED_TYPES.has(room.typeId) ? 0.8 : room.typeId === 'corridor' ? 0.35 : 0.5;
      }
      if (Object.prototype.hasOwnProperty.call(state.roomLightOverrides, room.id)) {
        lit = state.roomLightOverrides[room.id] ? 1 : 0;
      }
      const isMajor = activeIds.some((identifier) => majorFindings.has(identifier));
      const roomState = { active, lit, severity: Math.min(1, (waste / Math.max(roomShare, 0.0001)) / maximumWaste), effect: layout ? layout.effect : 'none', waste: waste * roomShare, activeIds, tier: isMajor ? 'major' : 'minor' };
      states[room.id] = roomState;
      if (active && topFinding) {
        /* Çox mərtəbəli zonada etiket yalnız bir otaqda (ortadakı mərtəbə) */
        const key = activeIds.join('+');
        const floorIndex = state.model.floors.indexOf(floor);
        labelOwner[key] = labelOwner[key] || [];
        labelOwner[key].push({ room, floorIndex });
      }
    }
  }
  for (const [key, owners] of Object.entries(labelOwner)) {
    owners.sort((first, second) => first.floorIndex - second.floorIndex);
    const owner = owners[Math.floor((owners.length - 1) / 2)];
    const ids = key.split('+');
    const total = ids.reduce((sum, identifier) => sum + (findingWaste[identifier] || 0), 0);
    const finding = findingById(ids[0]);
    const info = categoryInfo(finding ? finding.category : 'unknown');
    const floorsText = owners.length > 1 ? ` · ${owners.length} mərtəbə` : '';
    states[owner.room.id].labelTier = ids.some((identifier) => majorFindings.has(identifier)) ? 'major' : 'minor';
    states[owner.room.id].label = `<span class="tag-pin" aria-hidden="true">📍</span><span class="tag-short">${escapeHtml(ids.join(', '))} · ${formatNumber(total)}</span><span class="tag-full"><b>Yoxlanılmalı yer</b> · ${escapeHtml(info.short)} (fərziyyə) · ${formatNumber(total)} kVt·saat${floorsText}</span>`;
  }
  return { states, findingWaste, range, majorFindings };
}

let lastComputation = null;
/* ---------- İnsanlar: seçilmiş saatın insan sayı (data üstündür), miqyas "1 fiqur = N nəfər" ---------- */
function peopleHourIndex() {
  const hourly = state.analysis && state.analysis.hourly;
  if (!hourly) { return -1; }
  if (Number.isInteger(state.playbackHour) && state.playbackHour >= 0) { return Math.min(state.playbackHour, hourly.timestamp.length - 1); }
  return api.equipment ? api.equipment.currentHourIndex() : 0;
}
function updatePeople() {
  if (!state.model) { return; }
  const hourly = state.analysis && state.analysis.hourly;
  const index = peopleHourIndex();
  let count; let peak; let hour = null; let label;
  const known = hourly && hourly.occupancy ? hourly.occupancy.filter((value) => value !== null) : [];
  if (index >= 0 && known.length) {
    count = Number(hourly.occupancy[index]) || 0;
    peak = known.reduce((highest, value) => Math.max(highest, value), 0);
    hour = Number(String(hourly.timestamp[index]).slice(11, 13));
    const stamp = String(hourly.timestamp[index]);
    label = stamp.slice(8, 10) + '.' + stamp.slice(5, 7) + ' ' + stamp.slice(11, 16) + ' · datadan';
  } else {
    count = state.model.floors.reduce((sum, floor) => sum + floor.rooms.reduce((roomSum, room) => roomSum + (Number(room.capacity) || Number(room.people) || 0), 0), 0);
    peak = count;
    label = 'redaktordakı tutumdan (data yoxdur)';
  }
  people.setOccupancy(building, state.model, count, peak, hour);
  const info = people.info;
  $('#people-chip').innerHTML = `<b>${formatNumber(info.people)} nəfər</b><span>1 fiqur = ${info.scale} nəfər · ${info.figures} fiqur · ${escapeHtml(label)}</span>`;
  if (api.ui) { api.ui.setPeople('👥 ' + formatNumber(info.people)); }
}
api.updatePeople = updatePeople;
api.people = people;

function refresh() {
  if (!state.model) { return; }
  stage.markActivity();
  updatePeople();
  lastComputation = computeRoomStates();
  building.beginLightingBatch();
  try {
    building.setNight(state.isNight);
    building.applyRoomStates(lastComputation.states);
    building.setManualRoomLights(state.roomLightOverrides);
  } finally { building.endLightingBatch(); }
  updateEnergyVolumes();
  renderFloorPicker();
  updateAnomalyListState();
  renderTimelineReadout();
  drawTimeline();
  renderLegend();
}

/* ---------- Enerji rəng rejimi: otaqda hündürlüyü və rəngi enerjiyə görə olan həcm ---------- */
let energyVolumes = [];
const heatRamp = ['#2b6cb0', '#38a3a5', '#57cc99', '#f2c14e', '#f78154', '#e63946'];
function rampColor(fraction) {
  const position = Math.min(Math.max(fraction, 0), 1) * (heatRamp.length - 1);
  const lower = Math.floor(position);
  return new THREE.Color(heatRamp[lower]).lerp(new THREE.Color(heatRamp[Math.min(lower + 1, heatRamp.length - 1)]), position - lower);
}
function roomMetric(room) {
  if (state.colorMode === 'power') {
    /* Quraşdırılmış güc sıxlığı (kataloq cihazlarından), W/m² */
    const summary = api.equipment ? api.equipment.fresh().summary : null;
    const installed = summary && summary.rooms[room.id] ? summary.rooms[room.id].installedW : 0;
    return room.area > 0 ? installed / room.area : 0;
  }
  const energy = Number(room.energyKwhPerYear) || 0;
  return state.colorMode === 'intensity' ? (room.area > 0 ? energy / room.area : 0) : energy;
}
function metricRange() {
  const values = state.model.floors.flatMap((floor) => floor.rooms.map(roomMetric)).filter((value) => value > 0);
  return { minimum: values.length ? Math.min(...values) : 0, maximum: values.length ? Math.max(...values) : 1 };
}
function updateEnergyVolumes() {
  for (const volume of energyVolumes) { volume.parent && volume.parent.remove(volume); volume.geometry.dispose(); volume.material.dispose(); }
  energyVolumes = [];
  if (state.colorMode !== 'energy' && state.colorMode !== 'intensity' && state.colorMode !== 'power') { return; }
  const range = metricRange();
  for (const entry of building.roomEntries.values()) {
    const value = roomMetric(entry.room);
    if (value <= 0 || range.maximum <= range.minimum) { continue; }
    const fraction = (Math.log(value) - Math.log(range.minimum)) / (Math.log(range.maximum) - Math.log(range.minimum));
    const color = rampColor(fraction);
    const height = 0.4 + fraction * (entry.wallHeight - 0.4);
    const material = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.3 + fraction * 1.2, transparent: true, opacity: 0.25 + fraction * 0.3, depthWrite: false });
    const volume = new THREE.Mesh(new THREE.BoxGeometry(Math.max(entry.rectangle.width - 0.6, 0.3), height, Math.max(entry.rectangle.depth - 0.6, 0.3)), material);
    volume.position.set(entry.center.x, entry.floorY + height / 2 + 0.06, entry.center.z);
    volume.renderOrder = 2;
    entry.floorGroup.add(volume);
    energyVolumes.push(volume);
  }
}

/* ---------- Kamera ---------- */
function preferredDirection() {
  const direction = new THREE.Vector3(stage.camera.position.x - stage.controls.target.x, 0, stage.camera.position.z - stage.controls.target.z);
  if (direction.lengthSq() < 0.01) { direction.set(0.75, 0, 1); }
  return direction.normalize();
}
function resetCamera(instant) {
  const dimensions = building.dimensions();
  const height = building.totalHeight();
  stage.panLimits.maxTargetY = height + 30; /* sürüşdürmə hədəfi binanın üstündən çox uzaqlaşmasın */
  const span = Math.max(dimensions.width, height * 1.25, dimensions.depth);
  const distance = span * 1.6 + 26;
  const target = new THREE.Vector3(0, height * 0.42, 0);
  const position = new THREE.Vector3(distance * 0.62, height * 0.55 + distance * 0.38, distance * 0.85);
  if (instant) { stage.camera.position.copy(position); stage.controls.target.copy(target); stage.controls.update(); return; }
  stage.flyTo(position, target, 1400);
}
function focusRooms(roomIds, options = {}) {
  const centers = roomIds.map((roomId) => building.roomWorldCenter(roomId)).filter(Boolean);
  if (centers.length === 0) { return; }
  const box = new THREE.Box3();
  for (const roomId of roomIds) {
    const center = building.roomWorldCenter(roomId);
    if (!center) { continue; }
    const size = building.roomSize(roomId);
    box.expandByPoint(center.clone().add(new THREE.Vector3(size / 2, 2, size / 2)));
    box.expandByPoint(center.clone().sub(new THREE.Vector3(size / 2, 2, size / 2)));
  }
  const target = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2;
  const distance = Math.max(radius * 2.1, 26) + (options.extraDistance || 0);
  const direction = options.direction || preferredDirection();
  const elevation = options.elevation ?? 0.75;
  const position = new THREE.Vector3(target.x + direction.x * distance, target.y + distance * elevation, target.z + direction.z * distance);
  stage.flyTo(position, target, options.duration || 1500);
}
function focusFloor(floorIndex) {
  const dimensions = building.dimensions();
  const floorY = building.floorBaseY(floorIndex);
  const distance = Math.max(dimensions.width, dimensions.depth) * 1.12 + 10;
  const direction = preferredDirection();
  stage.flyTo(new THREE.Vector3(direction.x * distance * 0.55, floorY + distance * 0.85, direction.z * distance * 0.55 + 4), new THREE.Vector3(0, floorY + 1, 0), 1300);
}
api.focusRooms = focusRooms;
api.resetCamera = resetCamera;

/* ---------- Görünüş rejimləri ---------- */
function setViewMode(mode, options = {}) {
  state.viewMode = mode;
  document.querySelectorAll('#view-switch button, #view-switch-more button').forEach((button) => button.classList.toggle('on', button.dataset.view === mode));
  if (api.ui) { api.ui.setActiveView(mode); }
  if (mode === 'floor' && state.selectedFloorIndex < 0) {
    const selectedEntry = state.selectedRoomId ? building.roomEntries.get(state.selectedRoomId) : null;
    state.selectedFloorIndex = selectedEntry ? selectedEntry.floorIndex : Math.min(2, state.model.floors.length - 1);
  }
  if (mode !== 'floor') { state.selectedFloorIndex = mode === 'exploded' ? state.selectedFloorIndex : -1; }
  building.setLayout(mode, state.explode, mode === 'floor' ? state.selectedFloorIndex : -1);
  stage.markActivity();
  updateFloorRoomTags();
  renderFloorPicker();
  if (options.keepCamera) { return; }
  if (mode === 'floor') { if (state.planView) { focusPlanFloor(); } else { focusFloor(state.selectedFloorIndex); } if (!state.selectedRoomId) { renderDetailPanel(); } }
  else if (state.selectedRoomId && options.focusSelection !== false) { setTimeout(() => focusRooms([state.selectedRoomId]), 60); }
  else { setTimeout(() => resetCamera(), 60); }
}
api.setViewMode = setViewMode;

function selectFloor(floorIndex) {
  state.selectedFloorIndex = floorIndex;
  state.selectedRoomId = null;
  state.selectedFindingId = null;
  building.setSelected(null);
  setViewMode('floor', { keepCamera: true });
  if (state.planView) { focusPlanFloor(); } else { focusFloor(floorIndex); }
  renderDetailPanel();
}

/* Mərtəbə görünüşündə otaq adları */
let floorRoomTags = [];
function updateFloorRoomTags() {
  for (const tag of floorRoomTags) { tag.parent && tag.parent.remove(tag); tag.element.remove(); }
  floorRoomTags = [];
  if (state.viewMode !== 'floor' || state.selectedFloorIndex < 0) { return; }
  const floorEntry = building.floors[state.selectedFloorIndex];
  if (!floorEntry) { return; }
  for (const entry of floorEntry.rooms) {
    if (entry.rectangle.width * entry.rectangle.depth < 40) { continue; }
    const roomState = lastComputation && lastComputation.states[entry.room.id];
    if (roomState && roomState.label) { continue; }
    const element = document.createElement('div');
    element.className = 'room-tag';
    element.textContent = entry.room.name;
    const tag = new CSS2DObject(element);
    tag.userData.roomId = entry.room.id;
    tag.position.set(entry.center.x, entry.floorY + entry.wallHeight + 0.4, entry.center.z);
    entry.floorGroup.add(tag);
    floorRoomTags.push(tag);
  }
}

/* ---------- Seçim ---------- */
function selectRoom(roomId, shouldFocus) {
  const entry = building.roomEntries.get(roomId);
  if (!entry) { return; }
  state.selectedRoomId = roomId;
  state.selectedFindingId = null;
  building.setSelected(roomId);
  stopAutoRotate();
  if (state.viewMode === 'floor' && entry.floorIndex !== state.selectedFloorIndex) {
    state.selectedFloorIndex = entry.floorIndex;
    building.setLayout('floor', state.explode, entry.floorIndex);
    updateFloorRoomTags();
    renderFloorPicker();
  }
  /* Aşağı mərtəbədəki otaq yuxarıdan görünməz — həmin mərtəbəyə keçirik (yuxarı mərtəbələr kənara qalxır) */
  if (shouldFocus && state.viewMode !== 'floor' && entry.floorIndex < state.model.floors.length - 1) {
    state.selectedFloorIndex = entry.floorIndex;
    setViewMode('floor', { keepCamera: true });
  }
  if (shouldFocus) { setTimeout(() => focusRooms([roomId], { extraDistance: 2 }), 30); }
  renderDetailPanel();
  updateAnomalyListState();
  if (isEmbedded) { window.parent.postMessage({ type: 'theta-room-selected', roomName: entry.room.name, findingIds: entry.room.findingIds || [] }, '*'); }
}
function selectFinding(identifier, options = {}) {
  const finding = findingById(identifier);
  if (!finding) { return; }
  state.selectedFindingId = identifier;
  state.selectedRoomId = null;
  building.setSelected(null);
  stopAutoRotate();
  /* Seçilmiş dövr tapıntını əhatə etmirsə, tapıntının özünün dövrünə keç */
  const range = periodRange();
  if (!state.liveActiveFindings) {
    if (finding.kind !== 'recurring') { setCustomRange(finding.startDate, finding.endDate, identifier); }
    else if (findingWasteInRange(finding, range) <= 0.5) { setPeriod('year', 0); }
  }
  const rooms = roomsOfFinding(identifier);
  if (rooms.length && options.focus !== false) {
    const roomIds = rooms.map((room) => room.id);
    const floorIndexes = [...new Set(roomIds.map((roomId) => building.roomEntries.get(roomId)).filter(Boolean).map((entry) => entry.floorIndex))];
    const topFloorIndex = state.model.floors.length - 1;
    if (floorIndexes.length === 1 && floorIndexes[0] < topFloorIndex && options.focus !== false) {
      state.selectedFloorIndex = floorIndexes[0];
      setViewMode('floor', { keepCamera: true });
    } else if (state.viewMode === 'floor' || state.viewMode === 'exploded') { setViewMode('cutaway', { keepCamera: true }); }
    setTimeout(() => focusRooms(roomIds, options.cameraOptions || {}), 30);
  }
  renderDetailPanel();
  updateAnomalyListState();
}
function clearSelection() {
  state.selectedRoomId = null;
  state.selectedFindingId = null;
  building.setSelected(null);
  renderDetailPanel();
  updateAnomalyListState();
}
api.selectFinding = selectFinding;
api.selectRoom = selectRoom;
api.clearSelection = clearSelection;
api.roomsOfFinding = roomsOfFinding;
api.findingById = findingById;

function stopAutoRotate() {
  state.autoRotate = false;
  stage.controls.autoRotate = false;
  $('#rotate-button').classList.remove('on');
}

/* Boş dayananda bina öz-özünə yavaş fırlanır: 7 saniyə heç bir toxunuş olmayanda başlayır, siçan/klaviatura/touchpad
   hərəkəti olan kimi dayanır. Giriş, təqdimat, canlı demo, redaktor və plan görünüşündə işləmir (onlar kameranı özü idarə edir). */
const IDLE_ROTATE_MS = 7000;
const IDLE_ROTATE_SPEED = 0.45;
let lastInteraction = performance.now();
let idleRotating = false;
function noteInteraction() {
  lastInteraction = performance.now();
  if (idleRotating) { idleRotating = false; if (!state.autoRotate) { stage.controls.autoRotate = false; } }
}
for (const type of ['pointerdown', 'wheel', 'keydown', 'touchstart']) { window.addEventListener(type, noteInteraction, { capture: true, passive: true }); }
$('#stage-host').addEventListener('pointermove', noteInteraction, { passive: true });
function updateIdleRotation(now) {
  if (idleRotating && !stage.controls.autoRotate) { idleRotating = false; lastInteraction = now; }
  if (idleRotating || state.autoRotate) { return; }
  const busy = api.tour.isRunning() || api.intro.isRunning() || api.live.isOpen() || (api.core && api.core.isActive()) || stage.isFlying() || (state.viewMode === 'floor' && state.planView);
  if (busy) { lastInteraction = now; return; }
  if (now - lastInteraction < IDLE_ROTATE_MS) { return; }
  idleRotating = true;
  stage.controls.autoRotate = true;
  stage.controls.autoRotateSpeed = IDLE_ROTATE_SPEED;
}

/* ---------- KPI ---------- */
function renderKpis() {
  const row = $('#kpi-row');
  if (!state.analysis) {
    row.innerHTML = '<div class="kpi" style="grid-column:1/4"><div class="kpi-label">Nümunə model — analiz nəticəsi yüklənməyib. Ana səhifədən datanı analiz edin.</div></div>';
    $('#title-summary').textContent = 'Nümunə model';
    return;
  }
  const summary = state.analysis.summary;
  $('#title-summary').innerHTML = `israf <b class="danger">${formatNumber(summary.total_excess_kwh)}</b> kVt·saat = <b class="danger">${formatNumber(summary.total_excess_azn)}</b> AZN<br>qənaət ssenarisi <b class="good">${formatNumber(summary.annual_saving_azn)}</b> AZN${savingPer(summary)} · <b>${summary.finding_count}</b> dövr`;
  const highConfidence = summary.high_confidence_findings;
  row.innerHTML = `
    <div class="kpi danger"><div class="kpi-value">${formatNumber(summary.total_excess_kwh)}</div><div class="kpi-label">kVt·saat israf = ${formatNumber(summary.total_excess_azn)} AZN${summary.total_excess_uncertainty_kwh_95 ? ' ±' + formatNumber(summary.total_excess_uncertainty_kwh_95) : ''}</div></div>
    <div class="kpi good"><div class="kpi-value">${formatNumber(summary.annual_saving_azn)}<small>AZN</small></div><div class="kpi-label">qənaət, il (baza ssenarisi)${summary.annual_saving_co2_tonnes != null ? ' · ' + formatNumber(summary.annual_saving_co2_tonnes, 1) + ' t CO₂' : ''}</div></div>
    <div class="kpi"><div class="kpi-value">${summary.finding_count}</div><div class="kpi-label">israf dövrü${highConfidence ? ` · ${highConfidence} yüksək əminlik` : ''}</div></div>`;
  $('#model-badge-slot').innerHTML = modelBadgeHtml(summary);
}

/* ---------- Anomaliya siyahısı ---------- */
function renderAnomalyList() {
  const list = $('#anomaly-list');
  list.innerHTML = '';
  if (!state.analysis || state.analysis.findings.length === 0) {
    list.innerHTML = '<p class="panel-hint">Anomaliya yoxdur və ya analiz yüklənməyib.</p>';
    $('#anomaly-count').textContent = '';
    return;
  }
  const findings = [...state.analysis.findings].sort((first, second) => second.excessKwh - first.excessKwh);
  $('#anomaly-count').textContent = findings.length + ' dövr';
  for (const finding of findings) {
    const info = categoryInfo(finding.category);
    const badge = agreementBadge(finding);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'anomaly-card';
    card.dataset.finding = finding.identifier;
    card.style.setProperty('--card-color', info.color);
    const when = finding.kind === 'recurring' ? 'Hər qeyri-iş günü' : formatRange(finding.startDate, finding.endDate);
    card.innerHTML = `<div class="card-title">${escapeHtml(finding.identifier)} · ${escapeHtml(info.short)}</div><div class="card-kwh">${formatNumber(finding.excessKwh)}</div>
      <div class="card-meta">${escapeHtml(when)} · ${escapeHtml(finding.dayPart)}</div><div class="card-meta" style="text-align:right;grid-column:2">kVt·saat</div>
      <div class="card-badges"><span class="badge">${escapeHtml(info.zone)}</span><span class="badge ${badge.className}">${escapeHtml(badge.text)}</span></div>`;
    card.addEventListener('click', () => selectFinding(finding.identifier));
    card.addEventListener('mouseenter', () => { const rooms = roomsOfFinding(finding.identifier); if (rooms[0]) { building.setHover(rooms[0].id); } });
    card.addEventListener('mouseleave', () => building.setHover(state.hoveredRoomId));
    list.appendChild(card);
  }
  if (api.ui) { api.ui.staggerCards(); }
  updateAnomalyListState();
}
function updateAnomalyListState() {
  if (!lastComputation) { return; }
  document.querySelectorAll('.anomaly-card').forEach((card) => {
    const identifier = card.dataset.finding;
    const waste = lastComputation.findingWaste[identifier] || 0;
    card.classList.toggle('inactive', waste <= 0.5);
    const selectedRoom = state.selectedRoomId ? building.roomEntries.get(state.selectedRoomId) : null;
    card.classList.toggle('selected', state.selectedFindingId === identifier || Boolean(selectedRoom && (selectedRoom.room.findingIds || []).includes(identifier)));
    const kwhElement = card.querySelector('.card-kwh');
    const finding = findingById(identifier);
    if (finding && kwhElement) { kwhElement.textContent = formatNumber(state.period.mode === 'year' && !state.customRange ? finding.excessKwh : waste); }
  });
  const activeCount = Object.values(lastComputation.findingWaste).filter((value) => value > 0.5).length;
  $('#anomaly-hint').textContent = state.analysis ? `Seçilmiş dövrdə ${activeCount} aktiv israf. Kartı seçin — kamera həmin zonaya uçur.` : '';
}

/* ---------- Mərtəbə seçicisi ---------- */
function renderFloorPicker() {
  const picker = $('#floor-picker');
  picker.innerHTML = '';
  const buildingButton = document.createElement('button');
  buildingButton.className = 'floor-button building' + (state.viewMode !== 'floor' ? ' on' : '');
  buildingButton.title = 'Bütün bina (kəsik görünüş)';
  buildingButton.textContent = '⌂';
  buildingButton.addEventListener('click', () => { setViewMode('exterior'); });
  picker.appendChild(buildingButton);
  for (let floorIndex = state.model.floors.length - 1; floorIndex >= 0; floorIndex -= 1) {
    const floor = state.model.floors[floorIndex];
    const button = document.createElement('button');
    button.className = 'floor-button' + (state.viewMode === 'floor' && state.selectedFloorIndex === floorIndex ? ' on' : '');
    button.textContent = floor.shortName || String(floorIndex);
    button.title = floor.name;
    const hasActive = lastComputation && floor.rooms.some((room) => lastComputation.states[room.id] && lastComputation.states[room.id].active);
    if (hasActive) { const dot = document.createElement('span'); dot.className = 'alert-dot'; button.appendChild(dot); }
    button.addEventListener('click', () => selectFloor(floorIndex));
    picker.appendChild(button);
  }
}

/* ---------- Detal paneli ---------- */
function renderDetailPanel() {
  const panel = $('#detail-panel');
  if (state.mode === 'edit') { panel.hidden = true; if (api.core) { api.core.renderProps(); } return; }
  const body = $('#detail-body');
  const tariff = state.analysis ? state.analysis.tariff : 0.125;
  if (state.selectedFindingId) {
    const finding = findingById(state.selectedFindingId);
    const info = categoryInfo(finding.category);
    const rooms = roomsOfFinding(finding.identifier);
    body.innerHTML = `<div class="detail-title"><div class="eyebrow">Yoxlanılmalı yer (ehtimal) · ${escapeHtml(info.zone)}</div></div>
      ${actionCardHtml(finding.raw, state.analysis.summary)}
      <button type="button" class="small-button print-button" id="print-checklist">🖨 Yoxlama siyahısı (çap)</button>
      <details class="section"><summary>Binada harada? (${rooms.length} otaq) <span class="el-mark el-mark--simulated">simulyasiya</span></summary><div id="finding-rooms"></div></details>`;
    bindActionCard(body, state.analysis.resultId, finding.raw);
    body.querySelector('#print-checklist').addEventListener('click', () => printChecklist(finding, rooms));
    const roomsContainer = body.querySelector('#finding-rooms');
    for (const room of rooms) { roomsContainer.appendChild(roomRow(room)); }
    panel.hidden = false;
    $('#detail-back').hidden = true;
    return;
  }
  if (state.selectedRoomId) {
    const entry = building.roomEntries.get(state.selectedRoomId);
    if (!entry) { panel.hidden = true; return; }
    const room = entry.room;
    const roomType = state.model.roomTypes.find((type) => type.id === room.typeId) || { name: '—' };
    const roomState = lastComputation ? lastComputation.states[room.id] : null;
    const findings = (room.findingIds || []).map(findingById).filter(Boolean);
    const statusHtml = roomState && roomState.active
      ? `<p><span class="el-mark el-mark--simulated">simulyasiya: otağa bölgü</span></p><div class="big-number"><strong>${formatNumber(roomState.waste)}</strong><span>kVt·saat israf payı seçilmiş dövrdə${room.zoneShare && room.zoneShare < 1 ? ' (bu mərtəbənin payı)' : ''}</span></div>`
      : `<p class="panel-hint" style="margin:8px 6px">${findings.length ? 'Seçilmiş dövrdə bu otaqda israf görünmür.' : 'Bu otaqda israf aşkarlanmayıb.'}</p>`;
    body.innerHTML = `<div class="detail-title"><div class="eyebrow">${escapeHtml(entry.floor.name)} · ${escapeHtml(roomType.name)}</div><h3>${escapeHtml(room.name)}</h3></div>
      ${statusHtml}
      ${findings.map((finding) => storyHtml(finding, tariff)).join('')}
      <details class="section" ${findings.length ? '' : 'open'}><summary>Otaq məlumatı və redaktə</summary><div id="room-editor"></div></details>`;
    api.editor.renderRoomEditor(body.querySelector('#room-editor'), entry.floor, room);
    panel.hidden = false;
    $('#detail-back').hidden = false;
    $('#detail-back').textContent = '← ' + entry.floor.name;
    return;
  }
  if (state.viewMode === 'floor' && state.selectedFloorIndex >= 0) {
    const floor = state.model.floors[state.selectedFloorIndex];
    body.innerHTML = `<div class="detail-title"><div class="eyebrow">Mərtəbə</div><h3>${escapeHtml(floor.name)}</h3></div>${allocationFloorHtml(floor)}${headcountTableHtml(floor)}<div id="floor-editor"></div>`;
    api.editor.renderFloorEditor(body.querySelector('#floor-editor'), floor, state.selectedFloorIndex);
    panel.hidden = false;
    $('#detail-back').hidden = false;
    $('#detail-back').textContent = '← Bütün bina';
    return;
  }
  panel.hidden = true;
}
/* Rufatın paylanması (R4, analysis/allocation.py): bir sayğacın mərtəbə/otaq üzrə QAYDA İLƏ bölünməsi — ölçülməyib.
   allocation.note ekranda həmişə göstərilir. Otaq id-ləri (R{mərtəbə}.{n}) twin layout-un otaqlarına uyğun deyil,
   ona görə otaqlar ad ilə siyahıda verilir, 3D otaqlara bağlanmır (docs/team/Rufat.md). */
function allocationFloorHtml(floor) {
  const allocation = state.analysis && state.analysis.allocation;
  if (!allocation || !floor.floorNumber) { return ''; }
  const label = escapeHtml(allocation.label || 'simulyasiya');
  if (allocation.error || !Array.isArray(allocation.floors)) {
    return `<section class="section el-allocation"><h4>Enerji payı <span class="el-chip el-chip--waiting">${label}</span></h4><p class="muted small">Mərtəbə payı bu nəticədə hesablanmayıb.</p></section>`;
  }
  const entry = allocation.floors.find((item) => Number(item.level) === Number(floor.floorNumber));
  if (!entry) { return ''; }
  const tariff = state.analysis.tariff || 0.125;
  const floorsCount = allocation.floors.length;
  const tied = allocation.floors.filter((item) => item.rank === entry.rank).length;
  const maximumExcess = Math.max(...allocation.floors.map((item) => item.excess_kwh || 0), 1);
  const ranking = allocation.floors.slice().sort((first, second) => (second.excess_kwh - first.excess_kwh) || (second.level - first.level)).map((item) => `
      <li class="${item.level === entry.level ? 'current' : ''}"><span>${item.level}</span><i style="--share:${Math.round((item.excess_kwh || 0) / maximumExcess * 100)}%"></i><b>${formatNumber(item.excess_kwh || 0)}</b></li>`).join('');
  const rooms = (allocation.rooms || []).filter((room) => Number(room.level) === Number(entry.level)).sort((first, second) => second.excess_kwh - first.excess_kwh || second.annual_kwh - first.annual_kwh);
  const roomRows = rooms.map((room) => `<tr><td>${escapeHtml(room.name || room.id)}</td><td class="num">${formatNumber(room.annual_kwh || 0)}</td><td class="num">${formatNumber(room.excess_kwh || 0)}</td></tr>`).join('');
  const topDays = (entry.top_days || []).map((day) => `<li><span>${escapeHtml(day.date)}</span><b>+${formatNumber(day.excess_kwh)} kVt·saat</b></li>`).join('');
  return `<section class="section el-allocation" aria-label="Mərtəbənin enerji payı (simulyasiya)">
    <h4>Enerji payı <span class="el-chip el-chip--waiting">${label}</span></h4>
    <p class="el-allocation__note" role="note">${escapeHtml(allocation.note || 'Rəqəmlər qayda ilə bölünüb, ölçülməyib.')}</p>
    <div class="el-allocation__numbers">
      <div><span>İllik istehlak</span><b>${formatNumber(entry.annual_kwh || 0)}</b><small>kVt·saat</small></div>
      <div class="${entry.excess_kwh > 0 ? 'is-bad' : ''}"><span>İsraf payı</span><b>${formatNumber(entry.excess_kwh || 0)}</b><small>kVt·saat · ${formatNumber((entry.excess_kwh || 0) * tariff)} AZN</small></div>
      <div><span>Sıra (israf)</span><b>${entry.rank} / ${floorsCount}</b><small>${tied > 1 ? `${tied} mərtəbə eyni yerdə` : 'tək'}</small></div>
    </div>
    <details><summary>Mərtəbələr israf payına görə</summary><ol class="el-allocation__ranking">${ranking}</ol></details>
    ${topDays ? `<details><summary>Bu mərtəbənin ən çox israf olan günləri</summary><ul class="el-allocation__days">${topDays}</ul></details>` : ''}
    ${roomRows ? `<details><summary>Otaqlar (${rooms.length})</summary><table class="el-headcount-table"><thead><tr><th>Otaq</th><th class="num">İllik, kVt·saat</th><th class="num">İsraf</th></tr></thead><tbody>${roomRows}</tbody></table></details>` : ''}
    <p class="muted small">Metod: ${escapeHtml(allocation.method || '')}</p>
  </section>`;
}
/* W1-5: mərtəbələr üzrə pik insan sayı (layout faylından; mənbəsiz dəyərlər "fərz edilib") */
function headcountTableHtml(selectedFloor) {
  const floors = state.model.floors.filter((floor) => floor.floorNumber);
  if (!floors.length) { return ''; }
  const total = floors.reduce((sum, floor) => sum + (Number(floor.headcountPeak) || 0), 0);
  const assumed = floors.some((floor) => floor.assumed);
  const rows = floors.slice().reverse().map((floor) => `<tr class="${floor === selectedFloor ? 'current' : ''}"><td>${floor.floorNumber}</td><td>${escapeHtml(FLOOR_ROLE_NAMES[floor.role] || floor.role || '')}</td><td class="num">${formatNumber(floor.headcountPeak || 0)}</td></tr>`).join('');
  return `<details class="section el-headcount" open><summary>İnsan sayı mərtəbələr üzrə (pik)${assumed ? ' <span class="el-assumed">fərz edilib</span>' : ''}</summary>
    <table class="el-headcount-table"><thead><tr><th>Mərtəbə</th><th>Rol</th><th class="num">Nəfər</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td colspan="2">Cəmi</td><td class="num">${formatNumber(total)}</td></tr></tfoot></table></details>`;
}
/* Yoxlama siyahısı (çap): anomaliya zonasındakı otaqlar və cihazlar — texniki işçi üçün "nəyi yoxlamalı" (səbəb fərziyyədir) */
function printChecklist(finding, rooms) {
  const info = categoryInfo(finding.category);
  const catalog = api.equipment ? api.equipment.index : new Map();
  const roomRows = rooms.map((room) => {
    const floor = state.model.floors.find((item) => item.rooms.includes(room));
    const devices = (room.devices || []).map((device) => {
      const item = device.catalogId ? catalog.get(device.catalogId) : null;
      const power = item ? item.ratedPowerW * (Number(device.quantity) || 1) / 1000 : (Number(device.powerKw) || 0);
      return `<li>☐ ${escapeHtml(device.name)}${Number(device.quantity) > 1 ? ' × ' + device.quantity : ''} — ${formatNumber(power, 1)} kW${device.estimated ? ' (təxmini nümunə dəsti)' : ''}: iş rejimi, setpoint, iş saatından sonra sönürmü?</li>`;
    }).join('');
    return `<section><h3>${escapeHtml(floor ? floor.name : '')} · ${escapeHtml(room.name)}</h3><ul>${devices || '<li>☐ Otaqda qeydə alınmış cihaz yoxdur — yerində siyahıya alın</li>'}<li>☐ İşıqlar və rozetkalar iş saatından sonra sönür?</li><li>☐ Termostat / kondisioner setpointi (yay ≥ 24 °C, qış ≤ 21 °C)?</li></ul></section>`;
  }).join('');
  $('#print-sheet').innerHTML = `<h1>Yoxlama siyahısı · ${escapeHtml(finding.identifier)} · ${escapeHtml(info.short)}</h1>
    <p><b>${escapeHtml(state.model.building.name)}</b> · ${escapeHtml(formatRange(finding.startDate, finding.endDate))} · ${escapeHtml(finding.dayPart)} · artıq istehlak <b>${formatNumber(finding.excessKwh)} kVt·saat</b></p>
    <p>Ehtimal olunan səbəb (fərziyyə — ümumi sayğac avadanlığı təsdiqləmir): ${escapeHtml(finding.cause || info.short)}</p>
    <p>Tövsiyə olunan tədbir: ${escapeHtml(finding.measure || '')}</p>${roomRows}
    <p class="print-foot">Yoxlayan: ____________________ Tarix: ____________ Nəticə: ☐ təsdiqləndi ☐ təsdiqlənmədi</p>`;
  document.body.classList.add('printing');
  setTimeout(() => { window.print(); document.body.classList.remove('printing'); }, 50);
}

/* Kamera əlfəcinləri (təqdimatçı üçün): Shift+5…9 — saxla, 5…9 — uç */
const BOOKMARK_KEY = 'theta-camera-bookmarks';
function cameraBookmarks() { try { return JSON.parse(localStorage.getItem(BOOKMARK_KEY)) || {}; } catch (error) { return {}; } }
window.addEventListener('keydown', (event) => {
  const tag = (event.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.ctrlKey || event.metaKey || event.altKey) { return; }
  const match = /^Digit([5-9])$/.exec(event.code);
  if (match) {
    const slot = match[1];
    const bookmarks = cameraBookmarks();
    if (event.shiftKey) {
      bookmarks[slot] = { position: stage.camera.position.toArray(), target: stage.controls.target.toArray(), viewMode: state.viewMode, floor: state.selectedFloorIndex };
      try { localStorage.setItem(BOOKMARK_KEY, JSON.stringify(bookmarks)); } catch (error) { /* keç */ }
      if (api.core) { api.core.setStatus('Kamera əlfəcini ' + slot + ' saxlanıldı'); }
    } else if (bookmarks[slot]) {
      const bookmark = bookmarks[slot];
      if (bookmark.viewMode && bookmark.viewMode !== state.viewMode) { if (bookmark.viewMode === 'floor') { state.selectedFloorIndex = bookmark.floor; } setViewMode(bookmark.viewMode, { keepCamera: true }); }
      stage.flyTo(new THREE.Vector3().fromArray(bookmark.position), new THREE.Vector3().fromArray(bookmark.target), 1200);
    }
    event.preventDefault();
  }
  if (event.key.toLowerCase() === 'j' && !event.shiftKey) { toggleProjector(); }
});
/* Proyektor rejimi: şrift daha da böyük, ikinci dərəcəli HUD gizlənir */
function toggleProjector() {
  const on = !document.documentElement.classList.contains('projector');
  document.documentElement.classList.toggle('projector', on);
  $('#projector-button').classList.toggle('on', on);
  try { localStorage.setItem('theta-projector', on ? '1' : '0'); } catch (error) { /* keç */ }
}
$('#projector-button').addEventListener('click', toggleProjector);
try { if (localStorage.getItem('theta-projector') === '1') { document.documentElement.classList.add('projector'); $('#projector-button').classList.add('on'); } } catch (error) { /* keç */ }

/* Detal paneli açıq olanda dar ekranda anomaliya siyahısı və legend gizlənir (üst-üstə düşməsin) */
new MutationObserver(() => twinElement.classList.toggle('detail-open', !$('#detail-panel').hidden)).observe($('#detail-panel'), { attributes: true, attributeFilter: ['hidden'] });
/* Panellərin yuxarı kənarı alət panelinin və başlıq kartının real hündürlüyünə görə hesablanır (dar ekranda sətir artanda belə üst-üstə düşmür) */
function updateHudOffsets() {
  /* Alət paneli artıq solda şaquli relsdir (yuxarıda yer tutmur): sağ panellər yuxarı kənardan başlayır */
  const title = $('#hud-title').getBoundingClientRect();
  const host = twinElement.getBoundingClientRect();
  twinElement.style.setProperty('--hud-top', '14px');
  twinElement.style.setProperty('--left-top', Math.round(title.bottom - host.top + 10) + 'px');
  const editBar = $('#edit-toolbar');
  if (editBar && !editBar.hidden) { twinElement.style.setProperty('--edit-bar-height', Math.round(editBar.getBoundingClientRect().height + 10) + 'px'); }
}
new ResizeObserver(updateHudOffsets).observe($('#edit-toolbar'));
new ResizeObserver(updateHudOffsets).observe($('#toolbar'));
new ResizeObserver(updateHudOffsets).observe($('#hud-title'));
window.addEventListener('resize', updateHudOffsets);
function roomRow(room) {
  const row = document.createElement('div');
  row.className = 'room-row';
  const roomType = state.model.roomTypes.find((type) => type.id === room.typeId) || { color: '#888' };
  const entry = building.roomEntries.get(room.id);
  row.innerHTML = `<span class="swatch" style="background:${escapeHtml(roomType.color)}"></span><span class="grow"></span><span class="muted"></span>`;
  row.querySelector('.grow').textContent = room.name;
  row.querySelector('.muted').textContent = entry ? entry.floor.name : '';
  if (lastComputation && lastComputation.states[room.id] && lastComputation.states[room.id].active) { row.insertBefore(Object.assign(document.createElement('span'), { className: 'alert-dot' }), row.children[2]); }
  row.addEventListener('click', () => selectRoom(room.id, true));
  return row;
}
api.roomRow = roomRow;
api.renderDetailPanel = renderDetailPanel;

$('#detail-close').addEventListener('click', () => { clearSelection(); if (state.viewMode === 'floor') { $('#detail-panel').hidden = true; } });
$('#detail-back').addEventListener('click', () => {
  if (state.selectedRoomId) {
    const entry = building.roomEntries.get(state.selectedRoomId);
    state.selectedRoomId = null;
    building.setSelected(null);
    if (entry) { selectFloor(entry.floorIndex); }
    return;
  }
  setViewMode('exterior');
  renderDetailPanel();
});

/* ---------- Zaman sürgüsü ---------- */
const timelineCanvas = $('#timeline-canvas');
const timelineSlider = $('#timeline-slider');
let dailyWaste = [];
function setupTimeline() {
  const dates = allDates();
  dailyWaste = dates.map(() => 0);
  if (state.analysis && state.analysis.daily) {
    const daily = state.analysis.daily;
    const prediction = daily.ml_prediction || daily.baseline;
    dailyWaste = daily.actual.map((actual, index) => Math.max(0, actual - prediction[index]));
  }
  const months = $('#timeline-months');
  months.innerHTML = MONTH_SHORT.map((name) => `<span>${name}</span>`).join('');
  configureSlider();
  drawTimeline();
  renderTimelineReadout();
}
function configureSlider() {
  if (state.hourMode) { return; }
  const mode = state.period.mode;
  const maximum = mode === 'month' ? 11 : mode === 'week' ? Math.ceil(allDates().length / 7) - 1 : 0;
  timelineSlider.max = String(maximum);
  timelineSlider.value = String(Math.min(state.period.index, maximum));
  timelineSlider.disabled = mode === 'year';
  document.querySelectorAll('#period-switch button').forEach((button) => button.classList.toggle('on', button.dataset.period === mode && !state.customRange));
}
function cssToken(name, fallback) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; }
function drawTimeline() {
  const context = timelineCanvas.getContext('2d');
  const width = timelineCanvas.clientWidth;
  const height = 46;
  const ratio = window.devicePixelRatio || 1;
  timelineCanvas.width = Math.max(1, Math.round(width * ratio));
  timelineCanvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  if (state.hourMode && api.playback) {
    api.playback.drawHourChart(context, width, height);
    $('#timeline-months').innerHTML = api.playback.hourMonthsLabels();
    $('#timeline-months').dataset.mode = 'hours';
    return;
  }
  if ($('#timeline-months').dataset.mode === 'hours') { $('#timeline-months').innerHTML = MONTH_SHORT.map((name) => `<span>${name}</span>`).join(''); $('#timeline-months').dataset.mode = 'months'; }
  const dates = allDates();
  const count = dates.length;
  if (!count) { return; }
  const range = periodRange();
  const startIndex = Math.max(0, dates.indexOf(range.start));
  const endIndex = Math.max(startIndex, dates.lastIndexOf(range.end));
  const step = width / count;
  /* Seçilmiş dövrün fonu: ağ qrafik fonu üzərində zəif göy, tünd göy çərçivə */
  const colors = chartColors();
  context.fillStyle = colors.surface;
  context.fillRect(0, 0, width, height);
  context.fillStyle = 'rgba(0, 82, 204, 0.07)';
  context.fillRect(startIndex * step, 0, (endIndex - startIndex + 1) * step, height);
  context.strokeStyle = colors.forecast;
  context.lineWidth = 2;
  context.strokeRect(startIndex * step + 1, 1, (endIndex - startIndex + 1) * step - 2, height - 2);
  /* Anomaliya günləri */
  const anomalyDays = new Set();
  if (state.analysis) { for (const finding of state.analysis.findings) { if (finding.kind !== 'recurring') { for (const date of finding.dates) { anomalyDays.add(date); } } } }
  const maximum = Math.max(...dailyWaste, 1);
  dates.forEach((date, index) => {
    const value = dailyWaste[index] || 0;
    const barHeight = Math.max(1, (value / maximum) * (height - 6));
    const inside = index >= startIndex && index <= endIndex;
    context.fillStyle = anomalyDays.has(date) ? (inside ? colors.anomaly : colors.anomalyFill) : (inside ? cssToken('--color-slate-400', '#94A3B8') : colors.grid);
    context.fillRect(index * step, height - barHeight, Math.max(step - 0.4, 0.6), barHeight);
  });
}
function renderTimelineReadout() {
  if (!lastComputation || state.hourMode) { return; }
  const range = lastComputation.range;
  const active = Object.values(lastComputation.findingWaste).filter((value) => value > 0.5).length;
  const waste = Object.values(lastComputation.findingWaste).reduce((sum, value) => sum + value, 0);
  $('#timeline-readout').innerHTML = `<b>${escapeHtml(range.label)}</b><span>${active} aktiv israf · <span class="waste">${formatNumber(waste)} kVt·saat</span></span>`;
}
function setPeriod(mode, index) {
  state.customRange = null;
  state.period = { mode, index: index ?? 0 };
  configureSlider();
  refresh();
}
function setCustomRange(start, end, label) {
  state.customRange = { start, end, label: label ? label + ' · ' + formatRange(start, end) : formatRange(start, end) };
  configureSlider();
  refresh();
}
api.setPeriod = setPeriod;
api.setCustomRange = setCustomRange;
api.periodRange = periodRange;

new ResizeObserver(() => drawTimeline()).observe(timelineCanvas);
timelineSlider.addEventListener('input', () => {
  if (state.hourMode) { api.playback.setHour(Number(timelineSlider.value)); return; }
  state.customRange = null; state.period.index = Number(timelineSlider.value); refresh();
});
document.querySelectorAll('#period-switch button').forEach((button) => button.addEventListener('click', () => {
  stopPlayback();
  const mode = button.dataset.period;
  if (mode === 'hour') {
    if (api.playback.enterHourMode()) { document.querySelectorAll('#period-switch button').forEach((other) => other.classList.toggle('on', other === button)); }
    return;
  }
  api.playback.exitHourMode();
  let index = 0;
  if (mode === 'month') { const range = periodRange(); index = Number(range.start.slice(5, 7)) - 1; }
  setPeriod(mode, index);
}));
/* Kətan üzərində klik: həmin günün ayı/həftəsi */
timelineCanvas.parentElement.addEventListener('click', (event) => {
  if (state.hourMode) {
    const bounds = timelineCanvas.getBoundingClientRect();
    const fraction = (event.clientX - bounds.left) / bounds.width;
    api.playback.setHour(Math.max(0, state.playbackHour - 84 + Math.round(fraction * 168)));
    return;
  }
  if (state.period.mode !== 'year' && !state.customRange) { return; }
  const bounds = timelineCanvas.getBoundingClientRect();
  const dates = allDates();
  const dayIndex = Math.min(dates.length - 1, Math.max(0, Math.floor(((event.clientX - bounds.left) / bounds.width) * dates.length)));
  setPeriod('month', Number(dates[dayIndex].slice(5, 7)) - 1);
});

let playbackTimer = null;
function startPlayback() {
  if (state.period.mode !== 'week') { setPeriod('week', 0); }
  state.playing = true;
  $('#play-button').classList.add('playing');
  $('#play-button').textContent = '❚❚';
  playbackTimer = setInterval(() => {
    const maximum = Number(timelineSlider.max);
    if (state.period.index >= maximum) { stopPlayback(); return; }
    setPeriod('week', state.period.index + 1);
  }, 700);
}
function stopPlayback() {
  state.playing = false;
  clearInterval(playbackTimer);
  $('#play-button').classList.remove('playing');
  $('#play-button').textContent = '▶';
}
api.stopPlayback = stopPlayback;
$('#play-button').addEventListener('click', togglePlay);
function togglePlay() {
  if (state.hourMode) { if (api.playback.isPlaying()) { api.playback.stop(); } else { api.playback.play(); } return; }
  if (state.playing) { stopPlayback(); } else { startPlayback(); }
}

/* ---------- Legend ---------- */
function renderLegend() {
  const legend = $('#legend');
  if (state.colorMode === 'type') {
    legend.innerHTML = '<div class="legend-items">' + state.model.roomTypes.map((type) => `<span class="legend-item"><i style="background:${escapeHtml(type.color)}"></i>${escapeHtml(type.name)}</span>`).join('') + '</div>';
    return;
  }
  if (state.colorMode === 'energy' || state.colorMode === 'intensity' || state.colorMode === 'power') {
    const range = metricRange();
    legend.innerHTML = `<div class="muted">${state.colorMode === 'energy' ? 'İllik enerji, kVt·saat' : state.colorMode === 'power' ? 'Quraşdırılmış güc sıxlığı, W/m² (kataloq cihazları)' : 'Enerji intensivliyi, kVt·saat/m²'} — həcmin hündürlüyü və rəngi</div>
      <div class="ramp" style="background:linear-gradient(90deg,${heatRamp.join(',')})"></div><div class="ramp-labels"><span>${formatNumber(range.minimum)}</span><span>${formatNumber(range.maximum)}</span></div>`;
    return;
  }
  legend.innerHTML = `<div class="legend-items">
    <span class="legend-item"><i style="background:#c81e1e"></i><b>Qırmızı: ölçülmüş</b> — bina sayğacındakı artıq (rəqəmlər)</span>
    <span class="legend-item"><i style="background:#ffc400;box-shadow:0 0 8px #ffc400"></i><b>Sarı: ehtimal</b> — problemin mümkün yeri (AI fərziyyəsi)</span>
    <span class="legend-item"><i style="background:#2f7bff"></i><b>Mavi: simulyasiya</b> — otaq və cihazlara hesablama ilə bölgü</span>
    <span class="legend-item">Hissəciklər: təsir növü (istilik, soyutma, hava, işıq)${state.isNight ? '; gecə yanan pəncərələr' : ''}</span></div>`;
}

/* ---------- Hover və klik ---------- */
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const tooltip = $('#tooltip');
let pointerDown = null;
/* W1-5: cihaz üzərinə gələndə qırmızı etiket — "3.4 – Mərtəbə 3, avadanlıq 4: Stolüstü kompüter".
   Otaq qutusu ilə eyni mərtəbədə vurulan cihaz otaqdan üstündür. pickRoom raycaster-i artıq qurub. */
const deviceLabel = $('#device-label');
function showDeviceLabel(event, roomId) {
  const hits = raycaster.intersectObjects(building.visibleDevicePickMeshes(), false);
  const roomFloorIndex = roomId && building.roomEntries.get(roomId) ? building.roomEntries.get(roomId).floorIndex : null;
  const hit = hits.find((candidate) => roomFloorIndex === null || candidate.object.userData.floorIndex === roomFloorIndex);
  const entry = hit ? building.deviceEntries.get(hit.object.userData.entityId) : null;
  if (!entry) { deviceLabel.hidden = true; return false; }
  const { device, floor } = entry;
  const label = device.displayLabel || '';
  const floorText = floor.floorNumber ? 'Mərtəbə ' + floor.floorNumber : floor.name;
  const deviceNumber = label.includes('.') ? label.split('.')[1] : '';
  const quantity = Number(device.quantity) > 1 ? ` (${formatNumber(device.quantity)} əd.)` : '';
  deviceLabel.textContent = `${label ? label + ' – ' : ''}${floorText}, ${deviceNumber ? 'avadanlıq ' + deviceNumber + ': ' : ''}${device.name}${quantity}${device.assumed ? ' · fərz edilib' : ''}`;
  const bounds = twinElement.getBoundingClientRect();
  deviceLabel.hidden = false;
  /* Sağda detal paneli və ya ekran kənarı varsa, etiket kursorun soluna keçir */
  const detailPanel = $('#detail-panel');
  const rightLimit = (detailPanel && !detailPanel.hidden ? detailPanel.getBoundingClientRect().left - bounds.left : bounds.width) - 8;
  const cursorX = event.clientX - bounds.left;
  const labelWidth = deviceLabel.offsetWidth;
  deviceLabel.style.left = Math.max(8, cursorX + 16 + labelWidth <= rightLimit ? cursorX + 16 : cursorX - 16 - labelWidth) + 'px';
  deviceLabel.style.top = (event.clientY - bounds.top - 40) + 'px';
  stage.renderer.domElement.style.cursor = 'pointer';
  return true;
}
function pickRoom(event) {
  const bounds = stage.renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
  pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
  raycaster.setFromCamera(pointer, stage.camera);
  const hits = raycaster.intersectObjects(building.visiblePickMeshes(), false);
  return hits.length ? hits[0].object.userData.roomId : null;
}
/* PERF-4: pointermove saniyədə 60–250 dəfə gəlir, hər biri ~4,5 ms raycast (4 700 cihaz qutusu) idi.
   İndi kadr başına ən çox bir dəfə, sürüşdürmə (fırlatma) zamanı isə heç işləmir. */
let pendingHoverEvent = null;
stage.renderer.domElement.addEventListener('pointermove', (event) => {
  if (event.buttons && !(api.core && api.core.isActive())) { return; }
  if (!pendingHoverEvent) { requestAnimationFrame(() => { const queued = pendingHoverEvent; pendingHoverEvent = null; if (queued) { handleHover(queued); } }); }
  pendingHoverEvent = event;
});
function handleHover(event) {
  if (twinElement.classList.contains('presenting')) { return; }
  if (api.core && api.core.isActive()) { tooltip.style.display = 'none'; api.core.handleHover(event); return; }
  const roomId = pickRoom(event);
  if (roomId !== state.hoveredRoomId) { state.hoveredRoomId = roomId; building.setHover(roomId); }
  if (showDeviceLabel(event, roomId)) { tooltip.style.display = 'none'; return; }
  if (!roomId) { tooltip.style.display = 'none'; stage.renderer.domElement.style.cursor = 'grab'; return; }
  const entry = building.roomEntries.get(roomId);
  const roomType = state.model.roomTypes.find((type) => type.id === entry.room.typeId) || { name: '' };
  const roomState = lastComputation && lastComputation.states[roomId];
  tooltip.innerHTML = `<strong></strong><span></span>${roomState && roomState.active ? `<span class="tooltip-waste">⚠ ${formatNumber(roomState.waste)} kVt·saat israf payı (simulyasiya) — klikləyin</span>` : '<span>Ətraflı məlumat üçün klikləyin</span>'}`;
  tooltip.querySelector('strong').textContent = (entry.room.displayLabel ? entry.room.displayLabel + ' · ' : '') + entry.room.name;
  tooltip.querySelector('span').textContent = `${entry.floor.name} · ${roomType.name} · ${formatNumber(entry.room.area)} m²`;
  const bounds = twinElement.getBoundingClientRect();
  tooltip.style.left = Math.min(event.clientX - bounds.left + 16, bounds.width - 310) + 'px';
  tooltip.style.top = (event.clientY - bounds.top + 16) + 'px';
  tooltip.style.display = 'block';
  stage.renderer.domElement.style.cursor = 'pointer';
}
stage.renderer.domElement.addEventListener('pointerleave', () => { pendingHoverEvent = null; tooltip.style.display = 'none'; deviceLabel.hidden = true; state.hoveredRoomId = null; building.setHover(null); });
stage.renderer.domElement.addEventListener('pointerdown', (event) => { pointerDown = { x: event.clientX, y: event.clientY }; stopAutoRotate(); });
stage.renderer.domElement.addEventListener('pointerup', (event) => {
  if (!pointerDown) { return; }
  const moved = Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y);
  pointerDown = null;
  if (moved > 5 || twinElement.classList.contains('presenting')) { return; }
  if (api.core && api.core.isActive()) { api.core.handleClick(event); return; }
  const roomId = pickRoom(event);
  if (roomId) { selectRoom(roomId, true); }
});
/* İki klik: boş yerdə — görünüşü sıfırla; otaqda — həmin mərtəbəyə fokus (artıq o mərtəbədəsə, otağa yaxınlaş) */
stage.renderer.domElement.addEventListener('dblclick', (event) => {
  if ((api.core && api.core.isActive()) || twinElement.classList.contains('presenting')) { return; }
  const roomId = pickRoom(event);
  const entry = roomId ? building.roomEntries.get(roomId) : null;
  if (!entry) { resetCamera(); return; }
  if (state.viewMode === 'floor' && state.selectedFloorIndex === entry.floorIndex) { focusRooms([roomId]); return; }
  selectFloor(entry.floorIndex);
  selectRoom(roomId, false);
});
/* İstifadəçinin istənilən ilk hərəkəti (sürüşdürmə, fırlatma, təkər) avtomatik fırlanmanı dayandırır */
stage.controls.addEventListener('start', () => { if (!twinElement.classList.contains('presenting')) { stopAutoRotate(); } });
$('#reset-view-button').addEventListener('click', () => resetCamera());

/* ---------- Alət paneli ---------- */
document.querySelectorAll('#view-switch button, #view-switch-more button').forEach((button) => button.addEventListener('click', () => setViewMode(button.dataset.view)));
/* Əl ilə gecə/gündüz (səma rejimi "Gündüz"/"Gecə") */
function setNightManual(isNight) {
  state.isNight = isNight;
  stage.setNight(isNight);
  if (state.planView) { stage.scene.fog = null; }
  building.setNight(isNight);
  refresh();
}
function setNight(isNight) { if (api.playback) { api.playback.setSkyMode(isNight ? 'night' : 'day'); } else { setNightManual(isNight); } }
api.setNight = setNight;
api.setNightManual = setNightManual;
api.state = state;
api.stage = stage;
api.building = building;
api.refresh = refresh;

/* ---------- 2D plan görünüşü: yuxarıdan, dar bucaqlı kamera (demək olar ortoqrafik), sürükləmə = sürüşdürmə ---------- */
const planGrid = new THREE.Group();
planGrid.visible = false;
stage.scene.add(planGrid);
function buildPlanGrid(y) {
  while (planGrid.children.length) { const child = planGrid.children.pop(); child.geometry.dispose(); child.material.dispose(); }
  const minor = new THREE.GridHelper(240, 240, '#9fb4cc', '#9fb4cc');
  minor.material.transparent = true; minor.material.opacity = 0.18; minor.material.depthWrite = false;
  const major = new THREE.GridHelper(240, 48, '#5a7fa8', '#5a7fa8');
  major.material.transparent = true; major.material.opacity = 0.35; major.material.depthWrite = false;
  for (const grid of [minor, major]) { grid.position.y = y + 0.06; grid.renderOrder = 5; planGrid.add(grid); }
}
let savedCamera = null;
function setPlanView(enabled) {
  if (Boolean(state.planView) === enabled) { return; }
  state.planView = enabled;
  $('#plan-view-button').classList.toggle('on', enabled);
  twinElement.classList.toggle('plan-view', enabled);
  if (enabled) {
    savedCamera = { fov: stage.camera.fov, position: stage.camera.position.clone(), target: stage.controls.target.clone(), viewMode: state.viewMode };
    if (state.viewMode !== 'floor') {
      const groundIndex = Math.max(0, state.model.floors.findIndex((floor) => floor.kind === 'ground'));
      state.selectedFloorIndex = state.selectedFloorIndex >= 0 ? state.selectedFloorIndex : groundIndex;
      setViewMode('floor', { keepCamera: true });
    }
    stage.camera.fov = 14;
    stage.camera.updateProjectionMatrix();
    Object.assign(stage.controls, { enableRotate: false, minPolarAngle: 0, maxPolarAngle: 0.0001 });
    stage.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    stage.scene.fog = null;
    focusPlanFloor();
  } else {
    stage.camera.fov = savedCamera ? savedCamera.fov : 36;
    stage.camera.updateProjectionMatrix();
    Object.assign(stage.controls, { enableRotate: true, minPolarAngle: 0, maxPolarAngle: Math.PI * 0.485 });
    stage.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    stage.setNight(state.isNight);
    planGrid.visible = false;
    resetCamera();
  }
  stage.markActivity();
}
function focusPlanFloor() {
  const dimensions = building.dimensions();
  const index = Math.max(state.selectedFloorIndex, 0);
  const floorY = building.floorBaseY(index) + 0.4;
  buildPlanGrid(floorY);
  planGrid.visible = true;
  const span = Math.max(dimensions.width, dimensions.depth) + 24;
  const distance = span / (2 * Math.tan((stage.camera.fov * Math.PI / 180) / 2));
  const target = new THREE.Vector3(0, floorY, 2);
  stage.flyTo(new THREE.Vector3(target.x, floorY + distance, target.z + 0.01), target, 900);
}
api.setPlanView = setPlanView;
api.focusPlanFloor = focusPlanFloor;
$('#plan-view-button').addEventListener('click', () => setPlanView(!state.planView));
$('#ground-select').addEventListener('change', (event) => { building.setGroundMode(event.target.value); stage.markActivity(); });
/* Ekran koordinatı (Playwright yoxlamaları və təqdimat üçün) */
api.projectToScreen = (x, y, z) => {
  const vector = new THREE.Vector3(x, y, z).project(stage.camera);
  const bounds = stage.renderer.domElement.getBoundingClientRect();
  return { x: bounds.left + (vector.x + 1) / 2 * bounds.width, y: bounds.top + (1 - vector.y) / 2 * bounds.height };
};
$('#color-select').addEventListener('change', (event) => { state.colorMode = event.target.value; refresh(); });
/* "Effektlər və performans…" — ayrıca açar düymələri olan panel (settings.js) */
$('#effects-button').addEventListener('click', () => {
  if (twinElement.classList.contains('dock-hidden')) { $('#dock-handle').click(); }
  $('#settings-panel').hidden = !$('#settings-panel').hidden;
});
$('#settings-close').addEventListener('click', () => { $('#settings-panel').hidden = true; });
$('#rotate-button').addEventListener('click', () => {
  state.autoRotate = !state.autoRotate;
  stage.controls.autoRotate = state.autoRotate;
  $('#rotate-button').classList.toggle('on', state.autoRotate);
});
$('#camera-button').addEventListener('click', () => resetCamera());
$('#help-button').addEventListener('click', () => { $('#help-modal').hidden = false; });
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => { $('#' + button.dataset.close).hidden = true; }));
document.querySelectorAll('.modal-backdrop').forEach((backdrop) => backdrop.addEventListener('click', (event) => { if (event.target === backdrop) { backdrop.hidden = true; } }));

/* ---------- Qısayollar ---------- */
window.addEventListener('keydown', (event) => {
  const tag = (event.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') { if (event.key === 'Escape') { event.target.blur(); } return; }
  if (event.ctrlKey || event.metaKey || event.altKey) { return; }
  const key = event.key.toLowerCase();
  if (key === 'escape') { handleEscape(); event.preventDefault(); return; }
  if (api.tour.isRunning()) {
    if (key === 'arrowright') { api.tour.next(); }
    if (key === 'arrowleft') { api.tour.previous(); }
    if (key === ' ') { api.tour.togglePause(); event.preventDefault(); }
    return;
  }
  if (key === '1') { setViewMode('exterior'); }
  else if (key === '2') { setViewMode('cutaway'); }
  else if (key === '3') { setViewMode('floor'); }
  else if (key === '4') { setViewMode('exploded'); }
  else if (key === 'r') { resetCamera(); }
  else if (key === 'f') {
    if (state.selectedRoomId) { focusRooms([state.selectedRoomId]); }
    else if (state.selectedFindingId) { focusRooms(roomsOfFinding(state.selectedFindingId).map((room) => room.id)); }
  }
  else if (key === 'p') { api.tour.start(); }
  else if (key === 'l') { api.live.toggle(); }
  else if (key === 'n') { setNight(!state.isNight); }
  else if (key === 't') { setPlanView(!state.planView); }
  else if (key === ' ') { togglePlay(); event.preventDefault(); }
  else if (key === '?' || key === 'h') { $('#help-modal').hidden = false; }
});
function handleEscape() {
  const openModal = [...document.querySelectorAll('.modal-backdrop')].find((modal) => !modal.hidden);
  if (openModal) { openModal.hidden = true; return; }
  if (api.tour.isRunning() || !$('#summary-screen').hidden) { api.tour.stop(); return; }
  if (api.live.isOpen()) { api.live.close(); return; }
  if (api.core && api.core.handleEscape()) { return; }
  if (state.selectedRoomId || state.selectedFindingId) {
    const entry = state.selectedRoomId ? building.roomEntries.get(state.selectedRoomId) : null;
    clearSelection();
    if (state.viewMode === 'floor' && entry) { renderDetailPanel(); return; }
    if (state.viewMode !== 'floor') { resetCamera(); }
    return;
  }
  if (state.customRange) { setPeriod(state.period.mode, state.period.index); return; }
  if (state.viewMode === 'floor' || state.viewMode === 'exploded') { setViewMode('exterior'); renderDetailPanel(); return; }
  resetCamera();
}

/* ---------- Ana tətbiqlə əlaqə ---------- */
window.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'theta-analysis' && data.result) { hideLoading(); applyAnalysis(data.result, data.categories, data.parameters, data.rebuild !== false); }
  if (data.type === 'theta-focus-finding' && data.findingId) { selectFinding(data.findingId); }
  if (data.type === 'theta-intro-start') { const started = api.intro.start(); if (!started && isEmbedded) { window.parent.postMessage({ type: 'theta-intro-event', event: 'unavailable' }, '*'); } }
  if (data.type === 'theta-intro-stop') { api.intro.stop('skip'); }
  if (data.type === 'theta-model' && isValidModel(data.model)) { setModel(data.model); }
});

/* ---------- Animasiya ---------- */
let previousTime = performance.now();
let statusTimer = 0;
let declutterTimer = 0;
/* 3D etiketlər üst-üstə düşməsin: böyük itkili (və seçilmiş) zonanın etiketi üstünlük alır, kəsişən digərləri gizlənir */
const tagWorld = new THREE.Vector3();
function updateRoomTagVisibility() {
  for (const tag of floorRoomTags) {
    tag.getWorldPosition(tagWorld);
    const near = stage.camera.position.distanceTo(tagWorld) < 55;
    tag.element.classList.toggle('show', Boolean(state.planView) || near || tag.userData.roomId === state.hoveredRoomId);
  }
}
function declutterLabels() {
  updateRoomTagVisibility();
  const labels = [];
  for (const entry of building.roomEntries.values()) {
    if (!entry.effects || !entry.effects.label.visible) { continue; }
    const element = entry.effects.labelElement;
    const roomState = lastComputation && lastComputation.states[entry.room.id];
    const priority = (roomState ? roomState.waste : 0) + (state.selectedRoomId === entry.room.id ? 1e9 : 0) + (element.classList.contains('expanded') || element.matches(':hover') ? 1e10 : 0);
    labels.push({ element, priority, rect: element.getBoundingClientRect() });
  }
  /* Otaq adları da toqquşma yoxlamasına düşür (zona etiketlərindən aşağı prioritet) */
  for (const tag of floorRoomTags) {
    if (!tag.element.classList.contains('show') || !tag.element.offsetParent) { continue; }
    const hovered = tag.userData.roomId === state.hoveredRoomId;
    labels.push({ element: tag.element, priority: hovered ? 1e8 : -1, rect: tag.element.getBoundingClientRect() });
  }
  labels.sort((first, second) => second.priority - first.priority);
  const placed = [];
  for (const label of labels) {
    const overlaps = placed.some((rect) => !(label.rect.right < rect.left - 4 || label.rect.left > rect.right + 4 || label.rect.bottom < rect.top - 2 || label.rect.top > rect.bottom + 2));
    label.element.style.visibility = overlaps ? 'hidden' : 'visible';
    if (!overlaps) { placed.push(label.rect); }
  }
}
const statusChip = $('#status-chip');
function animate(now) {
  requestAnimationFrame(animate);
  const delta = Math.min((now - previousTime) / 1000, 0.1);
  previousTime = now;
  if ($('#stage-host').clientWidth === 0) { return; }
  stage.renderer.info.reset();
  stage.update(now);
  building.update(now / 1000, delta, stage.camera, stage.controls.target);
  people.update(now / 1000, delta);
  if (building.shadowsDirty) { stage.renderer.shadowMap.needsUpdate = true; building.shadowsDirty = false; }
  api.tour.update(now);
  api.intro.update(now);
  updateIdleRotation(now);
  api.live.update(now);
  api.core.update(now);
  api.playback.update(now);
  api.importer.update(now);
  stage.render();
  stage.trackFrame(now, delta);
  declutterTimer += delta;
  if (declutterTimer > 0.15) { declutterTimer = 0; declutterLabels(); }
  statusTimer += delta;
  if (statusTimer > 1) {
    statusTimer = 0;
    statusChip.textContent = `${Math.round(stage.fps)} FPS · keyfiyyət: ${stage.qualityLabel()}`;
    if (api.ui) { api.ui.setFps('· ' + Math.round(stage.fps) + ' FPS'); }
    window.__twinStats = { fps: Math.round(stage.fps), quality: stage.qualityLabel(), drawCalls: stage.renderer.info.render.calls, triangles: stage.renderer.info.render.triangles, people: people.info.people, figures: people.mesh.count, scale: people.info.scale };
  }
}
window.__cameraDistance = () => stage.camera.position.distanceTo(stage.controls.target);   /* yoxlama üçün (Playwright) */
window.__autoRotating = () => stage.controls.autoRotate;
window.__setQuality = (index, effects = true) => { stage.autoQuality = false; stage.qualityIndex = index; stage.effectsEnabled = effects; stage.frameTimes = []; stage.applyQuality(); };
function hideLoading() { $('#loading-screen').classList.add('done'); }

/* ---------- Başlanğıc ---------- */
/* Təqdimat və giriş: səsli izah (iframe-də ana səhifə oxuyur) və otaqdan karta xətt */
api.saveSettings = saveSettings;
api.speech = createSpeechClient();
api.leader = createLeaderLine(api);
api.tour = createTour(api, { speech: api.speech, leader: api.leader });
api.intro = createIntro(api, { speech: api.speech, leader: api.leader, notify: (detail) => { if (isEmbedded) { window.parent.postMessage({ type: 'theta-intro-event', ...detail }, '*'); } } });
api.live = createLiveDemo(api);
api.editor = createEditor(api, { setModel, VISUAL_STYLES, createId, createRoom, createDevice, createSampleModel, buildModelFromAnalysis, defaultBuildingParameters });
api.buildingTools = createBuildingTools(api);
api.equipment = createEquipment(api);
api.importer = createImportUi(api);
api.core = createEditorCore(api, mergeExtensions(api.buildingTools.extensions, api.equipment.extensions, api.importer.extensions));
api.buildingTools.attach(api.core);
api.equipment.attach(api.core);
api.importer.attach(api.core);
api.ui = createUiShell(api);
api.playback = createPlayback(api);
api.equipmentFactor = (load, context) => loadAtHour(load, context, { lightsOff: new Set(state.lightGroupsOff || []) }) / 1000;
api.drawTimeline = drawTimeline;
api.buildingTools.onUndergroundCreated((floor, kind) => { if (kind === 'parking') { api.equipment.equipParkingFloor(floor); } });
$('#people-button').addEventListener('click', () => { applySettingsChange({ people: !people.visible }); });

/* ---------- Parametrlər → Effektlər (W1-3): tək mənbə localStorage "elyaro-settings" ---------- */
function applyTwinSettings(settings) {
  applyDocumentClasses(settings);
  building.setSiteLayerVisible('trees', settings.trees);
  building.setSiteLayerVisible('grass', settings.grass);
  building.setSiteLayerVisible('cars', settings.cars);
  people.setVisible(settings.people);
  $('#people-button').classList.toggle('on', settings.people);
  $('#people-chip').hidden = !settings.people;
  $('#pill-people').classList.toggle('dim', !settings.people);
  stage.setFeatures({ shadows: settings.shadows, bloom: settings.glow, ambientOcclusion: settings.ambientOcclusion, stars: settings.stars });
  stage.renderer.shadowMap.needsUpdate = true;
}
function applySettingsChange(changes) { saveSettings(changes); }
renderSettingsPanel($('#settings-body'), { compact: false });
onSettingsChange(applyTwinSettings);
applyTwinSettings(loadSettings());

/* FPS 5 saniyə 30-dan aşağı qalarsa "Zəif kompüter" dəsti bir dəfə avtomatik açılır (istifadəçi geri qaytara bilər) */
let lowFpsSince = null;
const autoWeakWatchStart = performance.now() + 15000; /* yükləmə və ilk qurulma zamanı qısa düşüşlər sayılmır */
setInterval(() => {
  const settings = loadSettings();
  if (performance.now() < autoWeakWatchStart || settings.autoWeakApplied || settings.preset === 'weak' || document.hidden || twinElement.classList.contains('presenting') || !stage.fps) { lowFpsSince = null; return; }
  if (stage.fps < 30) {
    lowFpsSince = lowFpsSince || performance.now();
    if (performance.now() - lowFpsSince > 5000) {
      /* Avtomatik endirmə yalnız ağır 3D effektlərinə aiddir: yüngül CSS animasiyaları (təqdimat təqvimi, xətt, nömrələr)
         istifadəçinin seçimi ilə qalır. Əl ilə "Zəif kompüter" seçiləndə isə hamısı sönür. */
      applyPreset('weak', { autoWeakApplied: true, uiMotion: settings.uiMotion, shadows: settings.shadows });   /* kölgə dəyişməsi donma yaradır */
      $('#auto-weak-notice').hidden = false;
      lowFpsSince = null;
    }
  } else { lowFpsSince = null; }
}, 1000);
$('#auto-weak-undo').addEventListener('click', () => { applyPreset('balanced', { autoWeakApplied: true }); $('#auto-weak-notice').hidden = true; });
$('#auto-weak-close').addEventListener('click', () => { $('#auto-weak-notice').hidden = true; });
$('#tour-button').addEventListener('click', () => api.tour.start());
$('#live-button').addEventListener('click', () => api.live.toggle());
let viewBeforeElectricalSkeleton = 'exterior';
$('#network-button').addEventListener('click', () => {
  const enabling = !state.connectionsVisible;
  if (enabling && state.viewMode !== 'exploded') { viewBeforeElectricalSkeleton = state.viewMode; }
  state.connectionsVisible = !state.connectionsVisible;
  building.setConnectionsVisible(state.connectionsVisible);
  $('#network-button').classList.toggle('on', state.connectionsVisible);
  $('#network-button').dataset.connections = formatNumber(building.connectionSegmentCount || 0);
  if (state.connectionsVisible && state.viewMode !== 'exploded') { setViewMode('exploded'); }
  if (!state.connectionsVisible && state.viewMode === 'exploded') { setViewMode(viewBeforeElectricalSkeleton || 'exterior'); }
});
$('#lighting-button').addEventListener('click', () => api.playback.toggleLightsPanel());
api.setModel = setModel;
window.__twinApi = api;

async function start() {
  if (!isEmbedded) { $('#back-link').hidden = false; }
  await loadBuildingLayout();
  twinElement.dataset.layoutMode = LAYOUT_MODE;
  const storedModel = loadStoredModel();
  setModel(storedModel || createSampleModel());
  building.setConnectionsVisible(state.connectionsVisible);
  $('#network-button').classList.toggle('on', state.connectionsVisible);
  setViewMode('exterior', { keepCamera: true });
  const storedAnalysis = loadStoredAnalysis();
  if (storedAnalysis && storedAnalysis.findings) {
    state.analysis = storedAnalysis;
    renderKpis(); renderAnomalyList(); setupTimeline(); refresh();
  } else { renderKpis(); renderAnomalyList(); setupTimeline(); }
  requestAnimationFrame(animate);
  if (storedModel && storedAnalysis) { hideLoading(); }
  if (isEmbedded) {
    window.parent.postMessage({ type: 'theta-building-ready' }, '*');
    setTimeout(hideLoading, 400);
    return;
  }
  /* Ayrıca açıldıqda: serverdən son analizi götür (yoxdursa nümunə datanı analiz edir) */
  try {
    $('#loading-text').textContent = 'Analiz nəticəsi yüklənir…';
    const [resultResponse, defaultsResponse] = await Promise.all([fetch('../api/latest'), fetch('../api/defaults')]);
    if (resultResponse.status === 200) {
      const result = await resultResponse.json();
      const alreadyShown = state.analysis && state.analysis.resultId && state.analysis.resultId === result.result_id;
      if (alreadyShown) { state.analysis = createAnalysisContext(result); api.live.preparePresets(); refresh(); hideLoading(); return; }
      const defaults = defaultsResponse.ok ? await defaultsResponse.json() : {};
      applyAnalysis(result, defaults.categories && defaults.categories.categories ? defaults.categories.categories : defaults.categories, null, !storedModel || storedModel.source !== 'analysis');
    }
  } catch (error) { /* server yoxdur — nümunə model qalır */ }
  hideLoading();
}
start().catch((error) => {
  const message = error && error.stack ? error.stack : String(error);
  $('#loading-text').textContent = '3D xəta: ' + message;
});
