/* Nümunə rəqəmsal əkiz (Plan §2.1): 3D Model-in EYNİ binası, otaq və cihaz səviyyəsində detalla.
   Bina data faylından qurulur (example_twin.json → layout); 3D Model-in bina çəkən modulları (twin/stage.js,
   twin/building.js, twin/model.js) olduğu kimi istifadə olunur — 3D Model fayllarında dəyişiklik yoxdur.
   Data: scripts/generate_example_twin.py (simulyasiya + diaqnostika). Hər yerdə "Nümunə" kimi işarələnir. */
import * as THREE from 'three';
import { Stage } from '../twin/stage.js';
import { BuildingView } from '../twin/building.js';
import { buildModelFromLayout } from '../twin/model.js';
import { EQUIPMENT_CATALOG } from '../twin/data/equipment-catalog.js';
import { catalogIndex } from '../twin/editor/loads.js';
import { loadSettings, onSettingsChange } from '../settings.js';

const DATA_URL = new URLSearchParams(window.location.search).get('data') || './example/data/example_twin.json';
const MONTHS_SHORT = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'İyn', 'İyl', 'Avq', 'Sen', 'Okt', 'Noy', 'Dek'];
const STATUS_TEXT = { fault: 'Nasazlıq', waste: 'İsraf', normal: 'Normal' };
const STATUS_COLORS = { fault: '#ff2b2b', waste: '#ffb000' };
const EFFECT_BY_SYSTEM = { 'Kondisioner / VRF': 'cooling', 'Kondisioner / split': 'cooling', 'Çiller': 'cooling', 'Server soyutması': 'cooling',
  'AHU / ventilyasiya': 'air', 'Ventilyasiya': 'air', 'Elektrik qızdırıcı': 'heating', 'Su qızdırıcı': 'heating', 'İstilik (qazan)': 'heating' };
const CONTEXT = {
  occ: { label: 'İnsan sayı', color: 'rgba(0,150,120,0.35)', type: 'bar' },
  co_ppm: { label: 'CO, ppm', color: '#0E7A52' },
  fan_speed: { label: 'Fan sürəti, %', color: '#0E7A52' },
  filter_dp: { label: 'Filtr ΔP, Pa', color: '#B45309' },
  window: { label: 'Pəncərə (1 = açıq)', color: 'rgba(0,102,255,0.30)', type: 'bar' },
  heater_kw: { label: 'Qızdırıcı, kW', color: '#C2410C' },
  valve: { label: 'Klapan, %', color: '#0052CC' },
  starts: { label: 'Kompressor startı', color: 'rgba(200,30,30,0.45)', type: 'bar' },
  q_thermal: { label: 'Soyutma gücü, kW', color: '#0E7A52' },
};

const state = { data: null, month: -1, floorIndex: -1, roomId: null, deviceId: null, findingId: null, tab: 'overview', filter: 'all', system: 'all', hoveredRoom: null };
const byId = { rooms: new Map(), devices: new Map(), findings: new Map(), floors: new Map(), layoutDevices: new Map() };
const link = { roomToEntry: new Map(), entryToRoom: new Map(), deviceToEntry: new Map(), entryToDevice: new Map() };

/* ---------------- köməkçilər ---------------- */
function fmt(value, digits = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) { return '—'; }
  const [integerPart, fractionPart] = Math.abs(Number(value)).toFixed(digits).split('.');
  return (Number(value) < 0 ? '−' : '') + integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (fractionPart ? ',' + fractionPart : '');
}
function fmtEnergy(kwh) {
  if (Math.abs(kwh) >= 1e6) { return fmt(kwh / 1e6, 2) + ' GVt·saat'; }
  if (Math.abs(kwh) >= 1e4) { return fmt(kwh / 1e3, 1) + ' MVt·saat'; }
  return fmt(kwh) + ' kVt·saat';
}
function esc(text) { return String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const sum = (values) => values.reduce((total, value) => total + (Number(value) || 0), 0);
const inMonth = (values) => (state.month < 0 ? sum(values) : Number(values[state.month]) || 0);
const monthLabel = () => (state.month < 0 ? state.data.meta.year + ', bütün il' : state.data.months[state.month] + ' ' + state.data.meta.year);
function dateAz(text) { const [y, m, d] = text.split('-'); return `${Number(d)} ${MONTHS_SHORT[Number(m) - 1].toLowerCase()} ${y}`; }
const floorLabel = (key) => (byId.floors.get(String(key)) || {}).label || String(key);
const deviceName = (id) => { const d = byId.layoutDevices.get(id); return d ? d.name_az : id; };
function unitName(f) { if (!f.unit) { return ''; } const d = byId.layoutDevices.get(f.device_id); return d && d.category === 'ahu' ? `AHU-${f.unit}` : `aqreqat ${f.unit}`; }

function findingActive(f) {
  if (state.month < 0) { return true; }
  const sm = Number(f.start.split('-')[1]);
  const em = Number(f.end.split('-')[1]);
  return f.monthly_kwh[state.month] > 0 || (f.category === 'Nasazlıq' && state.month + 1 >= sm && state.month + 1 <= em);
}
function statusOf(ids) {
  const active = ids.map((id) => byId.findings.get(id)).filter((f) => f && findingActive(f));
  if (!active.length) { return 'normal'; }
  return active.some((f) => f.category === 'Nasazlıq') ? 'fault' : 'waste';
}

/* ---------------- 3D: 3D Model-in modulları ---------------- */
const host = document.getElementById('ex-canvas');
const stage = new Stage(host);
const building = new BuildingView(stage.scene);
building.setCatalog(catalogIndex(EQUIPMENT_CATALOG));
const markerGroup = new THREE.Group();
stage.scene.add(markerGroup);
const MARKER_GEOMETRY = new THREE.SphereGeometry(0.55, 16, 12);
const MARKER_MATERIALS = {
  fault: new THREE.MeshBasicMaterial({ color: '#ff2b2b', transparent: true, opacity: 0.9, depthTest: false }),
  waste: new THREE.MeshBasicMaterial({ color: '#ffb000', transparent: true, opacity: 0.9, depthTest: false }),
  selected: new THREE.MeshBasicMaterial({ color: '#0066ff', transparent: true, opacity: 0.95, depthTest: false }),
};

function applyTwinSettings(settings) {
  building.setSiteLayerVisible('trees', settings.trees);
  building.setSiteLayerVisible('grass', settings.grass);
  building.setSiteLayerVisible('cars', settings.cars);
  stage.setFeatures({ shadows: settings.shadows, bloom: settings.glow, ambientOcclusion: settings.ambientOcclusion, stars: settings.stars });
  stage.renderer.shadowMap.needsUpdate = true;
}

function buildBuilding(data) {
  const model = buildModelFromLayout(data.layout, null);
  model.building.name = data.layout.building.name;
  /* 3D Model problem effektini (nəbz, parıltı, etiket) yalnız tapıntısı olan otaqlar üçün yaradır */
  for (const floor of model.floors) {
    for (const room of floor.rooms) {
      const info = room.layoutRoomId ? data.rooms[room.layoutRoomId] : null;
      room.findingIds = info ? info.finding_ids.slice() : [];
    }
  }
  building.build(model);
  const dimensions = building.dimensions();
  stage.fitShadowToBuilding(dimensions.width, dimensions.depth, building.totalHeight());
  link.roomToEntry.clear(); link.entryToRoom.clear(); link.deviceToEntry.clear(); link.entryToDevice.clear();
  for (const entry of building.roomEntries.values()) {
    if (entry.room.layoutRoomId) { link.roomToEntry.set(entry.room.layoutRoomId, entry.room.id); link.entryToRoom.set(entry.room.id, entry.room.layoutRoomId); }
    if (entry.effects && entry.effects.labelElement && !entry.effects.labelElement.dataset.bound) {
      entry.effects.labelElement.dataset.bound = '1';
      entry.effects.labelElement.addEventListener('click', () => { const id = link.entryToRoom.get(entry.room.id); if (id) { selectRoom(id); } });
    }
  }
  for (const [entityId, entry] of building.deviceEntries) {
    if (entry.device.layoutDeviceId) { link.deviceToEntry.set(entry.device.layoutDeviceId, entityId); link.entryToDevice.set(entityId, entry.device.layoutDeviceId); }
  }
  applyTwinSettings(loadSettings());
  try { stage.renderer.compile(stage.scene, stage.camera); } catch (error) { /* yalnız optimallaşdırma */ }
}

function floorKeyOfIndex(index) { const floor = building.floors[index] && building.floors[index].floor; return floor ? (floor.floorNumber ?? 'roof') : null; }
function floorIndexOfKey(key) { return building.floors.findIndex((entry) => String(entry.floor.floorNumber ?? 'roof') === String(key)); }

function applyStates() {
  const states = {};
  for (const [roomId, room] of byId.rooms) {
    const entryId = link.roomToEntry.get(roomId);
    if (!entryId) { continue; }
    /* Mərtəbə seçiləndə yalnız həmin mərtəbənin problemləri yanır (digər mərtəbələrin etiketləri qarışmasın) */
    const entry = building.roomEntries.get(entryId);
    if (state.floorIndex >= 0 && entry && entry.floorIndex !== state.floorIndex) { continue; }
    const active = room.finding_ids.map((id) => byId.findings.get(id)).filter((f) => f && findingActive(f));
    if (!active.length) { continue; }
    const fault = active.some((f) => f.category === 'Nasazlıq');
    const kwh = sum(active.map((f) => inMonth(f.monthly_kwh)));
    const main = active.slice().sort((a, b) => inMonth(b.monthly_kwh) - inMonth(a.monthly_kwh))[0];
    states[entryId] = {
      active: true, severity: fault ? 1 : 0.6, tier: fault ? 'major' : 'minor', effect: EFFECT_BY_SYSTEM[main.system] || 'none',
      label: `<span class="tag-pin">${fault ? '⚠' : '●'}</span><span class="tag-short">${fmt(kwh)}</span><span class="tag-full">kVt·saat · ${esc(main.title)}</span>`,
      labelTier: fault ? 'major' : 'minor', status: fault ? 'fault' : 'waste',
    };
  }
  building.applyRoomStates(states);
  for (const entry of building.roomEntries.values()) {
    const roomState = states[entry.room.id];
    if (!roomState || !entry.effects) { continue; }
    const color = STATUS_COLORS[roomState.status];
    entry.effects.shellMaterial.uniforms.color.value.set(color);
    entry.effects.glowMaterial.color.set(color);
    entry.effects.labelElement.classList.toggle('ex-tag-fault', roomState.status === 'fault');
    entry.effects.labelElement.classList.toggle('ex-tag-waste', roomState.status === 'waste');
  }
  updateMarkers();
}

/* Problemli cihazların üstündə nöqtə (yalnız seçilmiş mərtəbədə) və seçilmiş cihaz */
function updateMarkers() {
  markerGroup.clear();
  if (state.floorIndex < 0 && !state.deviceId) { return; }
  for (const [deviceId, device] of byId.devices) {
    const status = statusOf(device.finding_ids);
    const selected = deviceId === state.deviceId;
    if (status === 'normal' && !selected) { continue; }
    const entityId = link.deviceToEntry.get(deviceId);
    const bounds = entityId ? building.deviceBounds(entityId) : null;
    if (!bounds || (state.floorIndex >= 0 && bounds.floorIndex !== state.floorIndex && !selected)) { continue; }
    const marker = new THREE.Mesh(MARKER_GEOMETRY, selected ? MARKER_MATERIALS.selected : MARKER_MATERIALS[status]);
    marker.position.copy(bounds.center).add(new THREE.Vector3(0, bounds.size.y / 2 + 0.9, 0));
    marker.renderOrder = 20;
    marker.userData.pulse = status === 'fault' || selected;
    markerGroup.add(marker);
  }
}

/* kamera (3D Model-dəki kimi) */
const direction = new THREE.Vector3(0.62, 0, 0.85).normalize();
function resetCamera(instant) {
  const dimensions = building.dimensions();
  const height = building.totalHeight();
  stage.panLimits.maxTargetY = height + 30;
  const span = Math.max(dimensions.width, height * 1.25, dimensions.depth);
  const distance = span * 1.6 + 26;
  const target = new THREE.Vector3(0, height * 0.42, 0);
  const position = new THREE.Vector3(distance * 0.62, height * 0.55 + distance * 0.38, distance * 0.85);
  if (instant) { stage.camera.position.copy(position); stage.controls.target.copy(target); stage.controls.update(); return; }
  stage.flyTo(position, target, 1300);
}
function focusFloor(index) {
  const dimensions = building.dimensions();
  const floorY = building.floorBaseY(index);
  const distance = Math.max(dimensions.width, dimensions.depth) * 1.12 + 10;
  stage.flyTo(new THREE.Vector3(direction.x * distance * 0.55, floorY + distance * 0.85, direction.z * distance * 0.55 + 4), new THREE.Vector3(0, floorY + 1, 0), 1200);
}
function focusRoom(entryId) {
  const center = building.roomWorldCenter(entryId);
  if (!center) { return; }
  const size = building.roomSize(entryId) || 12;
  const distance = Math.max(size * 2.6, 46);
  stage.flyTo(new THREE.Vector3(center.x + direction.x * distance, center.y + distance * 0.8, center.z + direction.z * distance), center, 1200);
}

let previous = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const delta = Math.min((now - previous) / 1000, 0.1);
  previous = now;
  if (document.hidden || host.clientWidth === 0) { return; }   // gizli olanda çəkmə yoxdur (3D Model ilə GPU-nu bölüşməsin)
  stage.renderer.info.reset();
  stage.update(now);
  building.update(now / 1000, delta, stage.camera, stage.controls.target);
  if (building.shadowsDirty) { stage.renderer.shadowMap.needsUpdate = true; building.shadowsDirty = false; }
  const pulse = 1 + 0.35 * Math.sin(now / 260);
  for (const marker of markerGroup.children) { marker.scale.setScalar(marker.userData.pulse ? pulse : 1); }
  stage.render();
  stage.trackFrame(now, delta);
}

/* seçim və hover */
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const tooltip = document.getElementById('ex-tooltip');
function pick(event) {
  const rect = stage.renderer.domElement.getBoundingClientRect();
  pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, stage.camera);
  const roomHits = raycaster.intersectObjects(building.visiblePickMeshes(), false);
  const roomEntryId = roomHits.length ? roomHits[0].object.userData.roomId : null;
  const roomFloor = roomEntryId && building.roomEntries.get(roomEntryId) ? building.roomEntries.get(roomEntryId).floorIndex : null;
  const deviceHit = raycaster.intersectObjects(building.visibleDevicePickMeshes(), false).find((hit) => roomFloor === null || hit.object.userData.floorIndex === roomFloor);
  const deviceId = deviceHit ? link.entryToDevice.get(deviceHit.object.userData.entityId) : null;
  return { roomId: roomEntryId ? link.entryToRoom.get(roomEntryId) : null, roomEntryId, deviceId };
}
let downAt = null;
stage.renderer.domElement.addEventListener('pointerdown', (event) => { downAt = { x: event.clientX, y: event.clientY }; });
stage.renderer.domElement.addEventListener('pointerup', (event) => {
  if (!downAt || Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 5) { return; }
  const hit = pick(event);
  if (hit.deviceId && byId.devices.has(hit.deviceId)) { selectDevice(hit.deviceId); } else if (hit.roomId) { selectRoom(hit.roomId); }
});
let pendingHover = null;
stage.renderer.domElement.addEventListener('pointermove', (event) => {
  if (event.buttons) { tooltip.hidden = true; return; }
  if (!pendingHover) { requestAnimationFrame(() => { const queued = pendingHover; pendingHover = null; if (queued) { showHover(queued); } }); }
  pendingHover = event;
});
stage.renderer.domElement.addEventListener('pointerleave', () => { pendingHover = null; tooltip.hidden = true; building.setHover(null); });
function showHover(event) {
  const hit = pick(event);
  if (hit.roomEntryId !== state.hoveredRoom) { state.hoveredRoom = hit.roomEntryId; building.setHover(hit.roomEntryId); }
  if (!hit.roomId && !hit.deviceId) { tooltip.hidden = true; stage.renderer.domElement.style.cursor = 'grab'; return; }
  stage.renderer.domElement.style.cursor = 'pointer';
  let html;
  if (hit.deviceId && byId.devices.has(hit.deviceId)) {
    const d = byId.layoutDevices.get(hit.deviceId);
    const info = byId.devices.get(hit.deviceId);
    const status = statusOf(info.finding_ids);
    html = `<b>${esc(d.name_az)} × ${d.quantity}</b><span>${fmt(inMonth(info.monthly_kwh))} kVt·saat (${esc(monthLabel())})${status !== 'normal' ? ' · <em class="is-' + status + '">' + STATUS_TEXT[status] + '</em>' : ''}</span>`;
  } else {
    const room = byId.rooms.get(hit.roomId);
    const excess = inMonth(room.excess_monthly_kwh);
    html = `<b>${esc(room.label ? room.label + ' · ' : '')}${esc(room.name)}</b><span>${esc(floorLabel(room.floor))} · ${fmt(room.area_m2)} m²${excess > 0 ? ` · artıq <em class="is-${room.status}">${fmt(excess)} kVt·saat</em>` : ' · normal'}</span>`;
  }
  tooltip.innerHTML = html;
  const rect = host.getBoundingClientRect();
  tooltip.style.left = Math.min(event.clientX - rect.left + 14, rect.width - 300) + 'px';
  tooltip.style.top = (event.clientY - rect.top + 14) + 'px';
  tooltip.hidden = false;
}

/* ---------------- naviqasiya ---------------- */
function selectFloor(index, { focus = true } = {}) {
  state.floorIndex = index;
  if (index < 0) { state.roomId = null; state.deviceId = null; building.setSelected(null); building.setLayout('cutaway', 7, -1); if (focus) { resetCamera(); } }
  else { building.setLayout('floor', 7, index); if (focus) { focusFloor(index); } }
  renderFloors();
  applyStates();
}
function selectRoom(roomId, { tab = 'room' } = {}) {
  const entryId = link.roomToEntry.get(roomId);
  state.roomId = roomId;
  state.deviceId = tab === 'device' ? state.deviceId : null;
  if (entryId) {
    const entry = building.roomEntries.get(entryId);
    if (entry && entry.floorIndex !== state.floorIndex) { selectFloor(entry.floorIndex, { focus: false }); }
    building.setSelected(entryId);
    focusRoom(entryId);
  }
  updateMarkers();
  setTab(tab);
}
function selectDevice(deviceId) {
  const device = byId.layoutDevices.get(deviceId);
  state.deviceId = deviceId;
  selectRoom(device.room_id, { tab: 'device' });
}
function selectFinding(findingId) {
  const f = byId.findings.get(findingId);
  state.findingId = findingId;
  state.deviceId = f.device_id;
  selectRoom(f.room_id, { tab: 'findings' });
}
function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.ex-tabs button').forEach((button) => button.classList.toggle('is-active', button.dataset.tab === tab));
  renderPanel();
}

function renderFloors() {
  const nav = document.getElementById('ex-floors');
  const items = [{ index: -1, label: 'Bütün bina', key: null }];
  for (let i = building.floors.length - 1; i >= 0; i -= 1) { const key = floorKeyOfIndex(i); items.push({ index: i, key, label: key === 'roof' ? 'Dam' : `${key}${suffix(key)}` }); }
  nav.innerHTML = items.map((item) => {
    const list = item.key === null ? state.data.findings.filter(findingActive) : state.data.findings.filter((f) => String(f.floor) === String(item.key) && findingActive(f));
    const status = !list.length ? 'normal' : list.some((f) => f.category === 'Nasazlıq') ? 'fault' : 'waste';
    return `<button type="button" data-floor="${item.index}" class="${state.floorIndex === item.index ? 'is-active' : ''}" aria-pressed="${state.floorIndex === item.index}">
      <b>${esc(item.label)}</b>${item.key === null ? '<span></span>' : `<span class="dot is-${status}"></span>`}<small>${list.length ? list.length + ' tapıntı' : 'normal'}</small></button>`;
  }).join('');
}
function suffix(number) {
  const n = Number(number);
  const last = n % 10;
  if (last) { return '-' + ['', 'ci', 'ci', 'cü', 'cü', 'ci', 'cı', 'ci', 'ci', 'cu'][last]; }
  const tens = (n % 100) / 10;
  if (!tens) { return '-cü'; }
  return '-' + ['', 'cu', 'ci', 'cu', 'cı', 'ci', 'cı', 'ci', 'ci', 'cı'][tens];
}
document.getElementById('ex-floors').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-floor]');
  if (!button) { return; }
  selectFloor(Number(button.dataset.floor));
  if (state.tab === 'room' || state.tab === 'device') { state.roomId = null; state.deviceId = null; building.setSelected(null); setTab('overview'); }
});
function renderMonths() {
  document.getElementById('ex-months').innerHTML = [`<button type="button" data-month="-1" class="${state.month < 0 ? 'is-active' : ''}">Bütün il</button>`,
    ...MONTHS_SHORT.map((m, i) => `<button type="button" data-month="${i}" class="${state.month === i ? 'is-active' : ''}">${m}</button>`)].join('');
}
document.getElementById('ex-months').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-month]');
  if (!button) { return; }
  state.month = Number(button.dataset.month);
  renderMonths(); renderFloors(); applyStates(); renderPanel();
});
document.querySelector('.ex-tabs').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-tab]');
  if (!button) { return; }
  if (button.dataset.tab === 'findings') { state.findingId = null; }
  setTab(button.dataset.tab);
});
document.getElementById('ex-data-input').addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) { return; }
  try { loadData(JSON.parse(await file.text())); } catch (error) { window.alert('Fayl oxunmadı: ' + error.message); }
  event.target.value = '';
});

/* ---------------- panel ---------------- */
const panel = document.getElementById('ex-panel');
let chart = null;
function renderPanel() {
  if (chart) { chart.destroy(); chart = null; }
  document.getElementById('ex-count').textContent = state.data.findings.filter(findingActive).length || '';
  if (state.tab === 'overview') { panel.innerHTML = overviewHtml(); }
  else if (state.tab === 'findings') {
    if (state.findingId) { const f = byId.findings.get(state.findingId); panel.innerHTML = findingHtml(f); drawEvidence(f); } else { panel.innerHTML = findingsHtml(); }
  } else if (state.tab === 'room') { panel.innerHTML = state.roomId ? roomHtml(state.roomId) : '<p class="ex-empty">3D-də otağa klikləyin və ya tapıntı seçin.</p>'; }
  else { panel.innerHTML = state.deviceId ? deviceHtml(state.deviceId) : '<p class="ex-empty">Mərtəbə seçin və cihaza klikləyin (otaq kartındakı cihaz siyahısından da seçmək olar).</p>'; }
  panel.scrollTop = 0;
}
panel.addEventListener('click', (event) => {
  const target = event.target.closest('[data-finding],[data-room],[data-device],[data-floor-go],[data-filter],[data-action]');
  if (!target) { return; }
  if (target.dataset.finding) { selectFinding(target.dataset.finding); }
  else if (target.dataset.room) { selectRoom(target.dataset.room); }
  else if (target.dataset.device) { selectDevice(target.dataset.device); }
  else if (target.dataset.floorGo !== undefined) { selectFloor(floorIndexOfKey(target.dataset.floorGo)); }
  else if (target.dataset.filter) { state.filter = target.dataset.filter; renderPanel(); }
  else if (target.dataset.action === 'back') { state.findingId = null; renderPanel(); }
  else if (target.dataset.action === 'copy') { copyWorkOrder(byId.findings.get(target.dataset.id), target); }
});
panel.addEventListener('change', (event) => { if (event.target.id === 'ex-system') { state.system = event.target.value; renderPanel(); } });

function overviewHtml() {
  const d = state.data;
  const consumption = state.month < 0 ? d.totals.annual_kwh : sum(d.floors.map((f) => f.monthly_kwh[state.month]));
  const active = d.findings.filter(findingActive);
  const excess = sum(active.map((f) => inMonth(f.monthly_kwh)));
  const bySystem = new Map();
  for (const f of active) { bySystem.set(f.system, (bySystem.get(f.system) || 0) + inMonth(f.monthly_kwh)); }
  const systems = [...bySystem.entries()].sort((a, b) => b[1] - a[1]);
  const maxSystem = Math.max(1, ...systems.map((s) => s[1]));
  const floors = d.floors.map((f) => ({ ...f, excess: inMonth(f.excess_monthly_kwh) })).filter((f) => f.excess > 0).sort((a, b) => b.excess - a.excess);
  const maxFloor = Math.max(1, ...floors.map((f) => f.excess));
  const v = d.validation;
  return `
    <p class="ex-note"><b>Nümunə:</b> ${/twin\/data\/building_layout\.json$/.test(d.meta.layout_source || '') ? 'bina 3D Model-dəki binadır' : 'bina data faylından qurulub'} (${esc(d.layout.building.name)}), amma bütün ölçmələr simulyasiyadır. Binanın BMS-i qoşulsa, eyni ekran real kanallarla qurulur.</p>
    <h2>${esc(monthLabel())}</h2>
    <div class="ex-kpis">
      <div class="ex-kpi"><span>Bina istehlakı</span><b>${fmtEnergy(consumption)}</b><small>${fmt(d.totals.room_count)} otaq · ${fmt(d.totals.device_unit_count)} cihaz</small></div>
      <div class="ex-kpi"><span>Artıq istehlak</span><b class="is-danger">${fmtEnergy(excess)}</b><small>${fmt(consumption ? (excess / consumption) * 100 : 0, 1)} % istehlakın</small></div>
      <div class="ex-kpi"><span>İtki, manat</span><b class="is-danger">${fmt(excess * d.meta.tariff_azn_per_kwh)} AZN</b><small>tarif ${fmt(d.meta.tariff_azn_per_kwh, 3)} AZN/kVt·saat</small></div>
      <div class="ex-kpi"><span>Tapıntı</span><b>${active.length}</b><small>${active.filter((f) => f.category === 'Nasazlıq').length} nasaz cihaz · CO₂ ${fmt(excess * d.meta.co2_kg_per_kwh / 1000, 1)} t</small></div>
    </div>
    <h3>Sistemlər üzrə artıq istehlak</h3>
    <div class="ex-bars">${systems.map(([name, kwh]) => `<div class="ex-bar"><span>${esc(name)}</span><div class="ex-bar__track"><div class="ex-bar__fill" style="width:${(kwh / maxSystem) * 100}%"></div></div><b>${fmt(kwh)} kVt·saat</b></div>`).join('') || '<p class="ex-empty">Bu ayda tapıntı yoxdur.</p>'}</div>
    <h3>Mərtəbələr üzrə</h3>
    <div class="ex-bars">${floors.map((f) => `<button type="button" class="ex-bar" data-floor-go="${esc(f.key)}"><span>${esc(f.label)}</span><div class="ex-bar__track"><div class="ex-bar__fill is-waste" style="width:${(f.excess / maxFloor) * 100}%"></div></div><b>${fmt(f.excess)} kVt·saat</b></button>`).join('')}</div>
    <h3>Ən böyük tapıntılar</h3>
    ${active.slice().sort((a, b) => inMonth(b.monthly_kwh) - inMonth(a.monthly_kwh)).slice(0, 5).map(cardHtml).join('')}
    <h3>Mühərrik yoxlanıb</h3>
    <div class="ex-ai"><span class="ex-ai__label">Yoxlama</span><br>Simulyasiyaya bilərəkdən <b>${v.injected_count}</b> problem yerləşdirilib. Diaqnostika siyahını görmədən, yalnız BMS kanallarından <b class="ex-ok">${v.detected_count} / ${v.injected_count}</b> tapıb, yalançı tapıntı: <b>${v.false_positive_ids.length}</b>.</div>
    <details class="ex-details"><summary>Yerləşdirilən problemlər</summary><ul>${v.injected.map((i) => `<li>${i.detected ? '✓' : '✗'} ${esc(floorLabel(byId.rooms.get(i.room_id).floor))}, ${esc(byId.rooms.get(i.room_id).name)}: ${esc(i.text)}</li>`).join('')}</ul></details>
    <h3>BMS-dən hansı data lazımdır</h3>
    <p class="ex-small ex-muted">İldə ~${fmt(d.totals.data_points / 1e6)} milyon ölçmə (15 dəqiqəlik). Real binada bu nöqtələr BMS-dən (BACnet/Modbus şlüzü və ya CSV ixracı) gəlir:</p>
    ${d.bms_points.map((g) => `<details class="ex-details"><summary>${esc(g.level)}</summary><ul>${g.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></details>`).join('')}
    <p class="ex-small ex-muted" style="margin-top:12px">Bina mənbəyi: <code>${esc(d.meta.layout_source)}</code>. Başqa bina üçün: generatora başqa layout faylı verin və nəticəni yuxarıdakı "Data faylı" ilə açın.</p>`;
}

function cardHtml(f) {
  const room = byId.rooms.get(f.room_id);
  return `<button type="button" class="ex-card ${f.category === 'Nasazlıq' ? 'is-fault' : ''}" data-finding="${f.id}">
    <div class="ex-card__head"><span class="ex-card__title">${esc(f.title)}</span><span class="ex-card__kwh">${fmt(inMonth(f.monthly_kwh))} kVt·saat</span></div>
    <div class="ex-card__meta">${esc(floorLabel(f.floor))} · ${esc(room.name)} · ${esc(f.category)} · ${fmt(inMonth(f.monthly_kwh) * state.data.meta.tariff_azn_per_kwh)} AZN</div></button>`;
}

function findingsHtml() {
  const systems = [...new Set(state.data.findings.map((f) => f.system))].sort();
  let list = state.data.findings.filter(findingActive);
  if (state.filter === 'fault') { list = list.filter((f) => f.category === 'Nasazlıq'); }
  if (state.filter === 'waste') { list = list.filter((f) => f.category !== 'Nasazlıq'); }
  if (state.system !== 'all') { list = list.filter((f) => f.system === state.system); }
  const floorKey = state.floorIndex >= 0 ? floorKeyOfIndex(state.floorIndex) : null;
  if (floorKey !== null) { list = list.filter((f) => String(f.floor) === String(floorKey)); }
  list.sort((a, b) => inMonth(b.monthly_kwh) - inMonth(a.monthly_kwh));
  return `
    <div class="ex-filters">
      ${[['all', 'Hamısı'], ['fault', 'Nasazlıq'], ['waste', 'İsraf']].map(([key, label]) => `<button type="button" data-filter="${key}" class="${state.filter === key ? 'is-active' : ''}">${label}</button>`).join('')}
      <select id="ex-system" aria-label="Sistem"><option value="all">Bütün sistemlər</option>${systems.map((s) => `<option value="${esc(s)}" ${state.system === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
    </div>
    <p class="ex-small ex-muted">${esc(monthLabel())}${floorKey !== null ? ' · ' + esc(floorLabel(floorKey)) + ' (bütün bina üçün solda "Bütün bina")' : ''} · ${list.length} tapıntı</p>
    ${list.map(cardHtml).join('') || '<p class="ex-empty">Bu seçimdə tapıntı yoxdur.</p>'}`;
}

function findingHtml(f) {
  const room = byId.rooms.get(f.room_id);
  const d = byId.layoutDevices.get(f.device_id);
  const max = Math.max(1, ...f.monthly_kwh);
  const kwh = inMonth(f.monthly_kwh);
  return `
    <button type="button" class="ex-back" data-action="back">← Bütün tapıntılar</button>
    <h2>${esc(f.title)}</h2>
    <div class="ex-chips"><span class="ex-chip is-${esc(f.severity)}">${esc(f.severity)}</span><span class="ex-chip ${f.category === 'Nasazlıq' ? 'is-fault' : 'is-waste'}">${esc(f.category)}</span>
      <button type="button" class="ex-chip is-link" data-room="${room ? f.room_id : ''}">${esc(floorLabel(f.floor))} · ${esc(room.name)}</button>
      <button type="button" class="ex-chip is-link" data-device="${f.device_id}">${esc(d.name_az)} × ${d.quantity}${f.unit ? ' · ' + esc(unitName(f)) : ''}</button></div>
    <div class="ex-kpis">
      <div class="ex-kpi"><span>Artıq istehlak${state.month >= 0 ? ' (' + MONTHS_SHORT[state.month] + ')' : ''}</span><b class="is-danger">${fmt(kwh)} kVt·saat</b><small>il üzrə ${fmt(f.excess_kwh)}</small></div>
      <div class="ex-kpi"><span>Manat</span><b class="is-danger">${fmt(kwh * state.data.meta.tariff_azn_per_kwh)} AZN</b><small>CO₂ ${fmt(kwh * state.data.meta.co2_kg_per_kwh)} kq</small></div>
      <div class="ex-kpi"><span>Dövr</span><b style="font-size:15px">${dateAz(f.start)} – ${dateAz(f.end)}</b><small>${f.days} gün · ${fmt(f.hours)} saat</small></div>
      <div class="ex-kpi"><span>Əminlik</span><div class="ex-confidence"><div><i style="width:${f.confidence}%"></i></div><b style="font-size:16px">${f.confidence} %</b></div><small>qayda: ${esc(f.rule)}</small></div>
    </div>
    <h3>AI diaqnozu</h3>
    <div class="ex-ai"><span class="ex-ai__label">Niyə artıq işləyib</span><br>${esc(f.cause)}</div>
    <h3>Sübut: ${esc(dateAz(f.evidence.date))}, ${esc(f.evidence.weekday)}${f.evidence.workday ? '' : ' (qeyri-iş günü)'}</h3>
    <div class="ex-chart"><canvas id="ex-evidence" aria-label="Sübut qrafiki: faktiki və gözlənilən güc"></canvas></div>
    <p class="ex-small ex-muted">Qırmızı sahə = faktiki güc gözləniləndən yuxarı (artıq kVt·saat). Gözlənilən: cədvəl, insan sayı, eyni tipli otaqlar və istehsalçı əyrisi ilə.</p>
    <h3>Aylar üzrə artıq kVt·saat</h3>
    <div class="ex-months-mini">${f.monthly_kwh.map((value, i) => `<div class="${value <= 0 ? 'is-zero' : ''} ${state.month === i ? 'is-current' : ''}" style="height:${Math.max(3, (value / max) * 100)}%" title="${MONTHS_SHORT[i]}: ${fmt(value)} kVt·saat"></div>`).join('')}</div>
    <div class="ex-months-axis">${MONTHS_SHORT.map((m) => `<span>${m[0]}</span>`).join('')}</div>
    <h3>Tövsiyə</h3>
    <div class="ex-action">${esc(f.action)}</div>
    <div class="ex-row"><button type="button" class="ex-btn is-primary" data-action="copy" data-id="${f.id}">İş sifarişini kopyala</button></div>`;
}

function drawEvidence(f) {
  const canvas = document.getElementById('ex-evidence');
  if (!canvas || !window.Chart) { return; }
  const s = f.evidence.series;
  const labels = s.actual_kw.map((_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
  const datasets = [
    { label: 'Gözlənilən, kW', data: s.expected_kw, borderColor: '#0052CC', borderDash: [6, 4], borderWidth: 2, pointRadius: 0, yAxisID: 'y', order: 2 },
    { label: 'Faktiki, kW', data: s.actual_kw, borderColor: '#0B1F2A', borderWidth: 2.2, pointRadius: 0, yAxisID: 'y', order: 1, fill: { target: 0, above: 'rgba(200,30,30,0.28)', below: 'rgba(0,0,0,0)' } },
  ];
  const scales = {
    x: { ticks: { maxTicksLimit: 9, font: { size: 11 } }, grid: { display: false } },
    y: { position: 'left', beginAtZero: true, title: { display: true, text: 'kW', font: { size: 11 } }, ticks: { font: { size: 11 } }, grid: { color: 'rgba(11,31,42,0.08)' } },
  };
  if (s.temp) {
    datasets.push({ label: 'Otaq temp., °C', data: s.temp, borderColor: '#6D28D9', borderWidth: 1.6, pointRadius: 0, yAxisID: 'yT' });
    if (s.setpoint) { datasets.push({ label: 'Setpoint, °C', data: s.setpoint, borderColor: '#6D28D9', borderDash: [2, 3], borderWidth: 1.2, pointRadius: 0, yAxisID: 'yT' }); }
    scales.yT = { position: 'right', title: { display: true, text: '°C', font: { size: 11 } }, ticks: { font: { size: 11 } }, grid: { display: false } };
  }
  const contextKey = Object.keys(CONTEXT).find((key) => s[key]);
  if (contextKey) {
    const c = CONTEXT[contextKey];
    datasets.push({ label: c.label, data: s[contextKey], type: c.type === 'bar' ? 'bar' : 'line', backgroundColor: c.color, borderColor: c.color, borderWidth: c.type === 'bar' ? 0 : 1.6,
      pointRadius: 0, yAxisID: 'yC', order: 5, barPercentage: 1, categoryPercentage: 1 });
    scales.yC = { position: 'right', display: !s.temp, beginAtZero: true, grid: { display: false }, ticks: { font: { size: 11 } } };
  }
  chart = new window.Chart(canvas, { type: 'line', data: { labels, datasets }, options: { responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: 'index', intersect: false }, plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } },
      tooltip: { callbacks: { label: (item) => `${item.dataset.label}: ${fmt(item.parsed.y, 2)}` } } }, scales } });
}

function avg(values) { const list = values.filter((v) => v !== null && v !== undefined); return list.length ? sum(list) / list.length : null; }
function roomHtml(roomId) {
  const room = byId.rooms.get(roomId);
  const direct = inMonth(room.direct_monthly_kwh);
  const hvac = inMonth(room.hvac_share_monthly_kwh);
  const excess = inMonth(room.excess_monthly_kwh);
  const total = direct + hvac;
  const temp = state.month < 0 ? avg(room.temp_monthly) : room.temp_monthly[state.month];
  const occ = state.month < 0 ? avg(room.occ_monthly) : room.occ_monthly[state.month];
  const status = statusOf(room.finding_ids);
  const findings = room.finding_ids.map((id) => byId.findings.get(id)).filter(findingActive);
  const top = room.top_device_id && inMonth(byId.devices.get(room.top_device_id).excess_monthly_kwh) > 0 ? room.top_device_id : null;
  const statement = top && findings.length ? `<div class="ex-statement">Bu otaqda artıq istehlakın əsas səbəbi <b>${esc(deviceName(top))}</b>: ${esc(monthLabel())} ərzində normadan <b>${fmt(inMonth(byId.devices.get(top).excess_monthly_kwh))} kVt·saat</b> (${fmt(inMonth(byId.devices.get(top).excess_monthly_kwh) * state.data.meta.tariff_azn_per_kwh)} AZN) çox. ${esc(findings[0].title)}.</div>` : '';
  const hvacText = { fcu: 'VRF kaset blokları', split: 'split kondisioner', crac: 'dəqiq kondisioner', none: 'kondisionersiz' }[room.hvac];
  return `
    <h2>${esc(room.label ? room.label + ' · ' : '')}${esc(room.name)}</h2>
    <div class="ex-chips"><span class="ex-chip is-${status}">${STATUS_TEXT[status]}</span><span class="ex-chip">${esc(floorLabel(room.floor))}</span><span class="ex-chip">${esc(room.type_label)}</span><span class="ex-chip">${fmt(room.area_m2)} m²</span></div>
    ${statement}
    <div class="ex-kpis">
      <div class="ex-kpi"><span>Enerji (${esc(state.month < 0 ? 'il' : MONTHS_SHORT[state.month])})</span><b>${fmt(total)} kVt·saat</b><small>cihazlar ${fmt(direct)}${hvac ? ' + soyutma/istilik payı ' + fmt(hvac) : ''}</small></div>
      <div class="ex-kpi"><span>Normal səviyyə</span><b>${fmt(Math.max(0, total - excess))} kVt·saat</b><small>artıq: <b style="color:var(--danger-text)">${fmt(excess)}</b></small></div>
      <div class="ex-kpi"><span>Orta temperatur (iş saatı)</span><b>${temp === null || temp === undefined ? '—' : fmt(temp, 1) + ' °C'}</b><small>${hvacText}${room.window_sensor ? ' · pəncərə sensoru' : ''}</small></div>
      <div class="ex-kpi"><span>Orta insan sayı (iş saatı)</span><b>${fmt(occ, 1)}</b><small>maksimum ${fmt(room.headcount)} nəfər</small></div>
    </div>
    ${findings.length ? `<h3>Tapıntılar</h3>${findings.map(cardHtml).join('')}` : ''}
    <h3>Cihazlar (${room.device_ids.length} qrup)</h3>
    <table class="ex-table"><thead><tr><th>Cihaz</th><th class="num">Say</th><th class="num">kVt·saat</th><th class="num">Artıq</th></tr></thead><tbody>
    ${room.device_ids.map((id) => { const info = byId.devices.get(id); const d = byId.layoutDevices.get(id); const st = statusOf(info.finding_ids); return `<tr class="is-click" data-device="${id}"><td><span class="dot is-${st}"></span>${esc(d.name_az)}</td><td class="num">${d.quantity}</td><td class="num">${fmt(inMonth(info.monthly_kwh))}</td><td class="num">${inMonth(info.excess_monthly_kwh) > 0 ? fmt(inMonth(info.excess_monthly_kwh)) : '—'}</td></tr>`; }).join('') || '<tr><td colspan="4" class="ex-muted">Cihaz yoxdur</td></tr>'}
    </tbody></table>`;
}

function deviceHtml(deviceId) {
  const d = byId.layoutDevices.get(deviceId);
  const info = byId.devices.get(deviceId);
  const room = byId.rooms.get(d.room_id);
  const status = statusOf(info.finding_ids);
  const max = Math.max(1, ...info.monthly_kwh);
  const findings = info.finding_ids.map((id) => byId.findings.get(id));
  const units = info.units ? `<h3>Aqreqatlar</h3><table class="ex-table"><thead><tr><th>Aqreqat</th><th class="num">kVt·saat</th><th>Vəziyyət</th></tr></thead><tbody>${info.units.map((u) => `<tr><td><span class="dot is-${u.status}"></span>${d.category === 'ahu' ? 'AHU-' + u.n : 'Aqreqat ' + u.n}</td><td class="num">${fmt(inMonth(u.monthly_kwh))}</td><td>${STATUS_TEXT[u.status]}</td></tr>`).join('')}</tbody></table>` : '';
  return `
    <h2>${esc(d.display_label ? d.display_label + ' · ' : '')}${esc(d.name_az)}</h2>
    <div class="ex-chips"><span class="ex-chip is-${status}">${STATUS_TEXT[status]}</span><button type="button" class="ex-chip is-link" data-room="${d.room_id}">${esc(floorLabel(room.floor))} · ${esc(room.name)}</button><span class="ex-chip">${esc(info.system)}</span></div>
    <div class="ex-kpis">
      <div class="ex-kpi"><span>Say × güc</span><b>${d.quantity} × ${fmt(d.rated_kw, d.rated_kw < 1 ? 3 : 1)} kW</b><small>quraşdırılmış ${fmt(d.quantity * d.rated_kw, 2)} kW</small></div>
      <div class="ex-kpi"><span>Enerji (${esc(state.month < 0 ? 'il' : MONTHS_SHORT[state.month])})</span><b>${fmt(inMonth(info.monthly_kwh))} kVt·saat</b><small>artıq: ${fmt(inMonth(info.excess_monthly_kwh))}</small></div>
    </div>
    <h3>Aylar üzrə istehlak</h3>
    <div class="ex-months-mini">${info.monthly_kwh.map((value, i) => `<div class="ex-neutral ${value <= 0 ? 'is-zero' : ''} ${state.month === i ? 'is-current' : ''}" style="height:${Math.max(3, (value / max) * 100)}%" title="${MONTHS_SHORT[i]}: ${fmt(value)} kVt·saat, artıq ${fmt(info.excess_monthly_kwh[i])}"></div>`).join('')}</div>
    <div class="ex-months-axis">${MONTHS_SHORT.map((m) => `<span>${m[0]}</span>`).join('')}</div>
    ${units}
    ${findings.length ? `<h3>Tapıntılar</h3>${findings.map(cardHtml).join('')}` : '<p class="ex-small ex-muted" style="margin-top:12px">Bu cihaz üzrə qaydalar pozuntu tapmayıb: cədvələ, insan sayına və eyni tipli cihazlara uyğun işləyir.</p>'}`;
}

function copyWorkOrder(f, button) {
  const room = byId.rooms.get(f.room_id);
  const d = byId.layoutDevices.get(f.device_id);
  const text = [`İŞ SİFARİŞİ (nümunə) · ${f.id}`, `Yer: ${floorLabel(f.floor)}, ${room.name}`, `Cihaz: ${d.name_az} × ${d.quantity}${f.unit ? ' (' + unitName(f) + ')' : ''}`,
    `Problem: ${f.title}`, `Dövr: ${dateAz(f.start)} – ${dateAz(f.end)}`, `Artıq: ${fmt(f.excess_kwh)} kVt·saat (${fmt(f.excess_azn)} AZN)`, `Diaqnoz: ${f.cause}`, `Görüləcək iş: ${f.action}`].join('\n');
  const done = () => { button.textContent = 'Kopyalandı ✓'; setTimeout(() => { button.textContent = 'İş sifarişini kopyala'; }, 1600); };
  if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done)); } else { fallbackCopy(text, done); }
}
function fallbackCopy(text, done) {
  const area = Object.assign(document.createElement('textarea'), { value: text });
  document.body.appendChild(area); area.select();
  try { document.execCommand('copy'); done(); } catch (error) { /* kopyalama mümkün deyil */ }
  area.remove();
}

/* ---------------- data ---------------- */
function loadData(data) {
  if (!data || !data.layout || !data.rooms || !data.findings) { throw new Error('bu, nümunə əkiz data faylı deyil'); }
  state.data = data;
  Object.assign(state, { month: -1, floorIndex: -1, roomId: null, deviceId: null, findingId: null, tab: 'overview' });
  for (const map of Object.values(byId)) { map.clear(); }
  Object.entries(data.rooms).forEach(([id, room]) => byId.rooms.set(id, room));
  Object.entries(data.devices).forEach(([id, device]) => byId.devices.set(id, device));
  data.layout.devices.forEach((device) => byId.layoutDevices.set(device.device_id, device));
  data.findings.forEach((f) => byId.findings.set(f.id, f));
  data.floors.forEach((floor) => byId.floors.set(String(floor.key), floor));
  document.getElementById('ex-building-name').textContent = data.layout.building.name;
  buildBuilding(data);
  building.setLayout('cutaway', 7, -1);
  resetCamera(true);
  renderMonths(); renderFloors(); applyStates();
  const params = new URLSearchParams(window.location.search);
  if (params.get('finding') && byId.findings.has(params.get('finding'))) { selectFinding(params.get('finding')); } else { setTab('overview'); }
}

async function start() {
  try {
    const response = await fetch(DATA_URL, { cache: 'no-cache' });
    if (!response.ok) { throw new Error('HTTP ' + response.status); }
    loadData(await response.json());
    onSettingsChange(applyTwinSettings);
    document.getElementById('ex-loading').hidden = true;
    requestAnimationFrame(animate);
  } catch (error) {
    document.getElementById('ex-loading').textContent = 'Nümunə data yüklənmədi (' + error.message + '). scripts/generate_example_twin.py işə salın.';
    console.error(error);
  }
}
start();
