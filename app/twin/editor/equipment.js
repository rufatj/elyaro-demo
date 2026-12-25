/* Avadanlıq kataloqu və elektrik şəbəkəsi (Mərhələ 3): kataloq paneli (sürüklə-burax), cihaz/rozetka/panel adapterləri,
   qoşulma (cihaz → rozetka/uzatma → panel), xətt üzrə yük və xəbərdarlıq, qidalanma mənbəyi (bina / şəhər xətti),
   canlı cəmlər, "Model vs sayğac" və ayrıca "Cihaz modeli dəqiqliyi", avadanlıq faylından kalibrlənmiş nümunə dəsti. */
import * as THREE from 'three';
import { EQUIPMENT_CATALOG } from '../data/equipment-catalog.js';
import {
  catalogIndex, deviceSpec, enumerateLoads, buildHourContexts, annualEnergy, hourlyModel, accuracyMetrics, summarizeLoads,
  electricalLoads, calibrateEquipmentGroups, placeCalibratedSet, loadAtHour, outletCapacityW, panelCapacityW
} from './loads.js';
import { snapObjectToWall, snapToGrid, rectangleSegments } from './snapping.js';
import { createId } from '../model.js';
import { escapeHtml, formatNumber } from '../story.js';

const $ = (selector) => document.querySelector(selector);
const round3 = (value) => Math.round(value * 1000) / 1000;
const SCHEDULE_TEXT = EQUIPMENT_CATALOG.schedules;

export function createEquipment(api) {
  const { state, stage, building } = api;
  const index = catalogIndex(EQUIPMENT_CATALOG);
  building.setCatalog(index);
  let core = null;
  let routingCircuitId = null;
  let cache = { key: null, contexts: null };
  let computed = null;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  /* ---------- Hesablamalar (model dəyişəndə yenilənir) ---------- */
  function hourContexts() {
    const hourly = state.analysis && state.analysis.hourly;
    const location = state.model.site.location;
    const key = hourly ? hourly.timestamp.length + '|' + hourly.timestamp[0] + '|' + location.latitude + '|' + location.longitude : null;
    if (cache.key !== key) { cache = { key, contexts: hourly ? buildHourContexts(hourly, location) : null }; }
    return cache.contexts;
  }
  function compute() {
    if (!state.model) { return null; }
    const contexts = hourContexts();
    const loads = enumerateLoads(state.model, index);
    const annual = annualEnergy(loads, contexts);
    const summary = summarizeLoads(loads, annual);
    const electric = electricalLoads(state.model, index);
    computed = { loads, annual, summary, electric, contexts, modeled: null, metrics: null };
    building.updateElectricStatus(electric);
    return computed;
  }
  /* Analiz datası modeldən sonra gələ bilər — saatlıq açar dəyişibsə yenidən hesablanır */
  function fresh() {
    if (!state.model) { return null; }
    const hourly = state.analysis && state.analysis.hourly;
    const location = state.model.site.location;
    const key = hourly ? hourly.timestamp.length + '|' + hourly.timestamp[0] + '|' + location.latitude + '|' + location.longitude : null;
    if (!computed || cache.key !== key) { compute(); }
    return computed;
  }
  function modeledSeries() {
    if (!computed) { compute(); }
    if (!computed.modeled && computed.contexts) {
      computed.modeled = hourlyModel(computed.loads, computed.contexts, { lightsOff: lightGroupsOff() });
      computed.metrics = accuracyMetrics(computed.modeled, state.analysis.hourly.actual);
    }
    return computed.modeled;
  }
  function lightGroupsOff() { return new Set(state.lightGroupsOff || []); }
  function currentHourIndex() {
    const hourly = state.analysis && state.analysis.hourly;
    if (!hourly) { return -1; }
    if (Number.isInteger(state.playbackHour) && state.playbackHour >= 0) { return Math.min(state.playbackHour, hourly.timestamp.length - 1); }
    const occupancy = hourly.occupancy || [];
    let best = 0;
    for (let hourIndex = 0; hourIndex < occupancy.length; hourIndex += 1) { if ((occupancy[hourIndex] || 0) > (occupancy[best] || 0)) { best = hourIndex; } }
    return best;
  }

  /* ---------- Köməkçilər ---------- */
  function findDevice(deviceId) {
    const visit = (floors, annex) => {
      for (const floor of floors) { for (const room of floor.rooms) { const device = (room.devices || []).find((item) => item.id === deviceId); if (device) { return { floor, room, device, annex }; } } }
      return null;
    };
    return visit(state.model.floors, null) || (state.model.annexes || []).map((annex) => visit(annex.floors || [], annex)).find(Boolean) || null;
  }
  function findOutlet(id) { return (state.model.electrical.outlets || []).find((outlet) => outlet.id === id) || null; }
  function findPanel(id) { return (state.model.electrical.panels || []).find((panel) => panel.id === id) || null; }
  function findSwitch(id) { return (state.model.electrical.switches || []).find((item) => item.id === id) || null; }
  function findCircuit(id) { return (state.model.electrical.circuits || []).find((item) => item.id === id) || null; }
  function sourceInfo(sourceId) { return EQUIPMENT_CATALOG.sources[sourceId] || EQUIPMENT_CATALOG.sources.typical; }
  function watts(value) { return value >= 1000 ? formatNumber(value / 1000, value >= 10000 ? 0 : 1) + ' kW' : formatNumber(value, value < 10 ? 1 : 0) + ' W'; }
  function powerLine(item) {
    const parts = [watts(item.ratedPowerW) + ' elektrik'];
    if (item.coolingCapacityKw) { parts.push(formatNumber(item.coolingCapacityKw, 1) + ' kW soyutma' + (item.coolingBtuPerHour ? ' (' + formatNumber(item.coolingBtuPerHour) + ' BTU/saat)' : '')); }
    if (item.capacityW) { parts.push('hədd ' + watts(item.capacityW)); }
    return parts.join(' · ');
  }
  function sourceBadge(sourceId) {
    const info = sourceInfo(sourceId);
    const label = info.kind === 'typical' ? 'tipik, mənbə yoxdur' : info.kind === 'standard' ? 'standart' : info.kind === 'datasheet-similar' ? 'yaxın modelin datasheet-i' : 'datasheet';
    return `<span class="source-badge ${info.kind === 'typical' ? 'typical' : 'sourced'}" title="${escapeHtml(info.title)}">${escapeHtml(label)}</span>`;
  }
  function floorIndexOf(floorId) { return state.model.floors.findIndex((floor) => floor.id === floorId); }
  function roomRect(floor, room) {
    const entry = building.roomEntries.get(room.id);
    if (entry) { return { x: entry.rectangle.centerX, z: entry.rectangle.centerZ, width: entry.rectangle.width, depth: entry.rectangle.depth }; }
    return room.rect || null;
  }

  /* ---------- Cihaz əlavə etmək ---------- */
  function addDeviceToRoom(floor, room, catalogId, options = {}) {
    const item = index.get(catalogId);
    const device = { id: createId('device'), name: item.name, catalogId, quantity: options.quantity || 1, powerSource: 'building' };
    if (options.position) { device.position = { x: round3(options.position.x), z: round3(options.position.z) }; device.rotation = round3(options.rotation || 0); }
    room.devices = room.devices || [];
    room.devices.push(device);
    core.commitModel(item.name + ' əlavə olundu: ' + room.name);
    core.select('device', device.id);
    return device;
  }
  function addElectrical(floor, item, position, rotation) {
    if (item.entity === 'panel') {
      const panel = { id: createId('panel'), name: item.name, catalogId: item.id, floorId: floor.id, ratedAmps: item.ratedAmps, phases: item.phases || 1, position: { x: round3(position.x), z: round3(position.z) }, rotation: round3(rotation || 0) };
      state.model.electrical.panels.push(panel);
      core.commitModel(item.name + ' əlavə olundu');
      core.select('panel', panel.id);
      return panel;
    }
    if (item.entity === 'switch') {
      const circuits = state.model.electrical.circuits.filter((circuit) => circuit.floorId === floor.id);
      const wallSwitch = { id: createId('switch'), name: item.name, catalogId: item.id, floorId: floor.id, ratedAmps: item.ratedAmps || 10, circuitId: circuits[0] ? circuits[0].id : null, controlledDeviceIds: [], position: { x: round3(position.x), z: round3(position.z) }, rotation: round3(rotation || 0) };
      state.model.electrical.switches.push(wallSwitch);
      core.commitModel(item.name + ' əlavə olundu');
      core.select('switch', wallSwitch.id);
      return wallSwitch;
    }
    const nearestPanel = state.model.electrical.panels.filter((panel) => panel.floorId === floor.id).sort((first, second) => distance(first.position, position) - distance(second.position, position))[0];
    const nearestCircuit = state.model.electrical.circuits.filter((circuit) => circuit.floorId === floor.id && (!nearestPanel || circuit.panelId === nearestPanel.id))[0];
    const outlet = { id: createId('outlet'), name: item.name, catalogId: item.id, kind: item.outletKind, floorId: floor.id, ratedAmps: item.ratedAmps, parentId: nearestPanel ? nearestPanel.id : null, circuitId: nearestCircuit ? nearestCircuit.id : null, position: { x: round3(position.x), z: round3(position.z) }, rotation: round3(rotation || 0) };
    state.model.electrical.outlets.push(outlet);
    core.commitModel(item.name + ' əlavə olundu' + (nearestPanel ? ' və ' + nearestPanel.name + '-ə qoşuldu' : ''));
    core.select('outlet', outlet.id);
    return outlet;
  }
  function addSiteDevice(item, position) {
    const object = item.siteType
      ? { id: createId('site'), type: item.siteType, x: round3(position.x), z: round3(position.z), rotation: 0, scale: 1, catalogId: item.id, powerSource: 'building' }
      : { id: createId('site'), type: 'siteDevice', name: item.name, x: round3(position.x), z: round3(position.z), rotation: 0, scale: 1, catalogId: item.id, powerSource: 'building' };
    state.model.site.objects.push(object);
    core.commitModel(item.name + ' ərazidə yerləşdirildi');
    core.select('site', object.id);
    return object;
  }
  function distance(first, second) { return Math.hypot((first.x || 0) - (second.x || 0), (first.z || 0) - (second.z || 0)); }

  /* Sürüklə-burax: buraxılan nöqtədə otaq varsa — otağa, yoxdursa (ərazi cihazıdırsa) — əraziyə */
  function roomAtPointer(event) {
    const bounds = stage.renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
    pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
    raycaster.setFromCamera(pointer, stage.camera);
    const hits = raycaster.intersectObjects(building.visiblePickMeshes(), false);
    if (!hits.length) { return null; }
    const entry = building.roomEntries.get(hits[0].object.userData.roomId);
    if (!entry) { return null; }
    const floorEntry = building.floors[entry.floorIndex];
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -((floorEntry ? floorEntry.currentY : 0) + entry.floorY));
    const point = new THREE.Vector3();
    raycaster.ray.intersectPlane(plane, point);
    return { entry, point };
  }
  function dropCatalogItem(catalogId, event) {
    const item = index.get(catalogId);
    if (!item) { return; }
    const target = roomAtPointer(event);
    if (target) {
      const { entry, point } = target;
      const rect = entry.rectangle;
      const inside = { x: Math.max(rect.centerX - rect.width / 2 + 0.3, Math.min(rect.centerX + rect.width / 2 - 0.3, snapToGrid(point.x, state.gridStep))), z: Math.max(rect.centerZ - rect.depth / 2 + 0.3, Math.min(rect.centerZ + rect.depth / 2 - 0.3, snapToGrid(point.z, state.gridStep))) };
      let rotation = 0;
      if (item.mounting === 'wall') {
        const walls = rectangleSegments(rect.centerX, rect.centerZ, rect.width, rect.depth, 0, 'room');
        const snapped = snapObjectToWall(inside, 0.3, walls, 3);
        if (snapped) { inside.x = round3(snapped.x); inside.z = round3(snapped.z); rotation = snapped.rotation + Math.PI; }
      }
      if (item.entity) { addElectrical(entry.floor, item, inside, rotation); return; }
      addDeviceToRoom(entry.floor, entry.room, catalogId, { position: inside, rotation });
      return;
    }
    const ground = core.pointOnGround(event);
    if (ground && (item.mounting === 'site' || ['lighting', 'security'].includes(item.category))) { addSiteDevice(item, { x: snapToGrid(ground.x, state.gridStep), z: snapToGrid(ground.z, state.gridStep) }); return; }
    core.setStatus('Bu cihazı otağın içinə buraxın (mərtəbə görünüşündə daha rahatdır)');
  }
  /* Klik (sürükləmədən): seçilmiş otağa avtomatik düzülüşlə, ərazi cihazı — kameranın baxdığı nöqtəyə */
  function addCatalogItemToSelection(catalogId) {
    const item = index.get(catalogId);
    const selection = state.selection;
    let roomFound = null;
    if (selection && selection.kind === 'room') {
      for (const floor of state.model.floors) { const room = floor.rooms.find((candidate) => candidate.id === selection.id); if (room) { roomFound = { floor, room }; } }
    }
    if (selection && selection.kind === 'device') { const found = findDevice(selection.id); if (found) { roomFound = { floor: found.floor, room: found.room }; } }
    if (roomFound) {
      const rect = roomRect(roomFound.floor, roomFound.room);
      if (item.entity) {
        const position = rect ? { x: rect.x - rect.width / 2 + 0.3, z: rect.z } : { x: 0, z: 0 };
        addElectrical(roomFound.floor, item, position, Math.PI / 2);
        return;
      }
      addDeviceToRoom(roomFound.floor, roomFound.room, catalogId);
      return;
    }
    if (item.mounting === 'site' || ['lighting', 'security'].includes(item.category)) { addSiteDevice(item, { x: stage.controls.target.x, z: stage.controls.target.z }); return; }
    core.setStatus('Əvvəlcə otaq seçin və ya cihazı 3D-də otağın içinə sürükləyin');
  }

  /* ---------- Adapterlər ---------- */
  function connectToNearestOutlet(deviceId) {
    const found = findDevice(deviceId);
    const entry = building.deviceEntries.get(deviceId);
    if (!found || !entry) { return; }
    const position = entry.positions[0];
    const candidates = state.model.electrical.outlets.filter((outlet) => outlet.floorId === found.floor.id);
    if (!candidates.length) { core.setStatus('Bu mərtəbədə rozetka yoxdur — kataloqdan "Rozetka 16 A" əlavə edin'); return; }
    candidates.sort((first, second) => distance(first.position, position) - distance(second.position, position));
    found.device.outletId = candidates[0].id;
    core.commitModel(found.device.name + ' → ' + candidates[0].name + ' qoşuldu');
  }
  function loadBar(info) {
    if (!info) { return ''; }
    const percent = Math.round(info.ratio * 100);
    const statusText = info.status === 'over' ? 'Hədd aşılıb!' : info.status === 'warn' ? 'Həddə yaxındır (≥ 80%)' : 'Normal';
    return `<div class="load-bar ${info.status}"><div class="load-fill" style="width:${Math.min(100, percent)}%"></div></div><p class="load-text ${info.status}">${watts(info.loadW)} / ${watts(info.capacityW)} · ${percent}% · ${statusText}</p>`;
  }
  const adapters = {
    device: {
      label: (id) => { const found = findDevice(id); return found ? found.device.name + (Number(found.device.quantity) > 1 ? ' × ' + found.device.quantity : '') : 'Cihaz'; },
      exists: (id) => Boolean(findDevice(id)),
      bounds: (id) => building.deviceBounds(id),
      modes: (id) => { const found = findDevice(id); return found && (found.device.position || (Number(found.device.quantity) || 1) <= 4) && !found.annex ? ['translate', 'rotate'] : []; },
      apply(id, result) {
        const { device } = findDevice(id);
        const entry = building.deviceEntries.get(id);
        const first = entry ? entry.positions[0] : null;
        const bounds = building.deviceBounds(id);
        const offsetX = first && bounds ? first.x - bounds.center.x : 0;
        const offsetZ = first && bounds ? first.z - bounds.center.z : 0;
        device.position = { x: round3(result.position.x + offsetX), z: round3(result.position.z + offsetZ) };
        device.rotation = round3(result.rotation);
      },
      remove(id) { const found = findDevice(id); if (found) { found.room.devices = found.room.devices.filter((device) => device.id !== id); } },
      copy(id) { const found = findDevice(id); return found ? { roomId: found.room.id, device: JSON.parse(JSON.stringify(found.device)) } : null; },
      paste(data) {
        let target = null;
        for (const floor of state.model.floors) { const room = floor.rooms.find((item) => item.id === data.roomId); if (room) { target = room; } }
        const copy = { ...data.device, id: createId('device'), estimated: false };
        if (copy.position) { copy.position = { x: copy.position.x + 1, z: copy.position.z + 1 }; }
        delete copy.outletId;
        target.devices.push(copy);
        return copy.id;
      },
      renderProps(body, id, helpers) {
        const { device, room, floor } = findDevice(id);
        const spec = deviceSpec(device, index);
        const item = spec.item;
        if (!computed) { compute(); }
        const loadIndex = computed.loads.findIndex((load) => load.device.id === id);
        const annual = loadIndex >= 0 ? computed.annual[loadIndex] : null;
        body.insertAdjacentHTML('beforeend', `<p class="panel-hint">${escapeHtml(floor.name)} · ${escapeHtml(room.name)}</p>`
          + (device.estimated ? '<p class="estimate-badge">Təxmini nümunə dəsti — avadanlıq faylının qrupundan kalibrlənib</p>' : '')
          + (item ? `<div class="spec-card"><div class="spec-power">${escapeHtml(powerLine(item))}</div>
            <div class="spec-row"><span>Gözləmə gücü</span><b>${escapeHtml(watts(item.standbyPowerW || 0))}</b></div>
            <div class="spec-row"><span>İş rejimi</span><b>${escapeHtml(SCHEDULE_TEXT[item.schedule] || item.schedule)}</b></div>
            <div class="spec-row"><span>Yük əmsalı</span><b>${formatNumber((item.loadFactor ?? 1) * 100)}%</b></div>
            <div class="spec-row"><span>Mənbə</span><b>${sourceBadge(item.source)}</b></div>
            <p class="spec-source">${escapeHtml(sourceInfo(item.source).title)}${item.standbySource && item.standbySource !== item.source ? ' · Gözləmə: ' + escapeHtml(sourceInfo(item.standbySource).title) : ''}${item.remark ? ' · ' + escapeHtml(item.remark) : ''}</p></div>`
            : `<p class="panel-hint">Kataloqsuz cihaz: ${escapeHtml(formatNumber(spec.ratedW / 1000, 1))} kW × ${escapeHtml(String(device.hoursPerDay || 0))} saat/gün.</p>`)
          + `<p class="props-big">${escapeHtml(watts(spec.ratedW * (Number(device.quantity) || 1)))}<small> quraşdırılmış</small></p>`
          + (annual !== null ? `<p class="panel-hint">Təxmini illik: <b>${formatNumber(annual)} kVt·saat</b> (datadakı insan sayı, temperatur və günəşə görə)</p>` : '<p class="panel-hint">İllik təxmin üçün saatlıq data lazımdır.</p>'));
        body.appendChild(helpers.field('Say', helpers.numberInput(device.quantity || 1, (value) => { device.quantity = Math.max(1, Math.round(value)); device.estimated = false; helpers.commitModel('Cihaz sayı dəyişdi'); }, { step: 1, min: 1 })));
        body.appendChild(helpers.field('Qidalanma mənbəyi', helpers.selectInput([{ value: 'building', label: 'Binanın şəbəkəsi (istehlaka daxildir)' }, { value: 'city', label: 'Şəhər şəbəkəsi / dövlət xətti (cəmə daxil deyil)' }], device.powerSource || 'building', (value) => { device.powerSource = value; helpers.commitModel('Qidalanma mənbəyi dəyişdi'); })));
        const outlets = state.model.electrical.outlets.filter((outlet) => outlet.floorId === floor.id);
        body.appendChild(helpers.field('Qoşulma (rozetka / uzatma)', helpers.selectInput([{ value: '', label: '— qoşulmayıb —' }, ...outlets.map((outlet) => ({ value: outlet.id, label: outlet.name + ' · ' + watts(outletCapacityW(outlet)) }))], device.outletId || '', (value) => { device.outletId = value || undefined; helpers.commitModel(value ? 'Cihaz rozetkaya qoşuldu' : 'Qoşulma ayrıldı'); })));
        const circuits = state.model.electrical.circuits.filter((circuit) => circuit.floorId === floor.id);
        body.appendChild(helpers.field('Avtomat / elektrik xətti', helpers.selectInput([{ value: '', label: '— qoşulmayıb —' }, ...circuits.map((circuit) => ({ value: circuit.id, label: circuit.name }))], device.circuitId || '', (value) => { device.circuitId = value || undefined; helpers.commitModel('Cihazın avtomatı dəyişdi'); })));
        const switches = state.model.electrical.switches.filter((item) => item.floorId === floor.id);
        body.appendChild(helpers.field('İdarə edən açar', helpers.selectInput([{ value: '', label: '— açarsız —' }, ...switches.map((item) => ({ value: item.id, label: item.name }))], device.switchId || '', (value) => {
          for (const item of switches) { item.controlledDeviceIds = (item.controlledDeviceIds || []).filter((deviceId) => deviceId !== device.id); }
          device.switchId = value || undefined;
          if (value) { const item = findSwitch(value); item.controlledDeviceIds = [...new Set([...(item.controlledDeviceIds || []), device.id])]; }
          helpers.commitModel('Cihazın açarı dəyişdi');
        })));
        if (device.outletId && computed.electric.outlets[device.outletId]) { body.insertAdjacentHTML('beforeend', loadBar(computed.electric.outlets[device.outletId])); }
        body.appendChild(helpers.actionRow([['Ən yaxın rozetkaya qoş', '', () => connectToNearestOutlet(id)], ['Kopyala', '', helpers.duplicate], ['Sil', 'danger', helpers.deleteSelection]]));
      }
    },
    outlet: {
      label: (id) => (findOutlet(id) || { name: 'Rozetka' }).name,
      exists: (id) => Boolean(findOutlet(id)),
      bounds: (id) => building.electricBounds(id),
      modes: () => ['translate', 'rotate'],
      apply(id, result) { const outlet = findOutlet(id); outlet.position = { x: round3(result.position.x), z: round3(result.position.z) }; outlet.rotation = round3(result.rotation); },
      remove(id) {
        state.model.electrical.outlets = state.model.electrical.outlets.filter((outlet) => outlet.id !== id);
        for (const outlet of state.model.electrical.outlets) { if (outlet.parentId === id) { outlet.parentId = null; } }
        forEachDevice((device) => { if (device.outletId === id) { delete device.outletId; } });
      },
      copy(id) { return JSON.parse(JSON.stringify(findOutlet(id))); },
      paste(data) { const copy = { ...data, id: createId('outlet'), position: { x: data.position.x + 0.6, z: data.position.z } }; state.model.electrical.outlets.push(copy); return copy.id; },
      renderProps(body, id, helpers) {
        const outlet = findOutlet(id);
        if (!computed) { compute(); }
        const parents = [...state.model.electrical.panels.filter((panel) => panel.floorId === outlet.floorId).map((panel) => ({ value: panel.id, label: '⚡ ' + panel.name })), ...state.model.electrical.outlets.filter((item) => item.floorId === outlet.floorId && item.id !== id && item.kind === 'socket').map((item) => ({ value: item.id, label: '🔌 ' + item.name }))];
        body.insertAdjacentHTML('beforeend', `<div class="spec-card"><div class="spec-power">${escapeHtml(outlet.kind === 'extension' ? 'Uzatma' : 'Rozetka')} · ${outlet.ratedAmps} A · hədd ${escapeHtml(watts(outletCapacityW(outlet)))}</div><p class="spec-source">${escapeHtml(sourceInfo(index.get(outlet.catalogId) ? index.get(outlet.catalogId).source : 'typical').title)}</p></div>`);
        body.insertAdjacentHTML('beforeend', '<h4 class="props-subtitle">Bu xəttin yükü</h4>' + loadBar(computed.electric.outlets[id]));
        body.appendChild(helpers.field('Qoşulduğu yer (panel və ya rozetka)', helpers.selectInput([{ value: '', label: '— qoşulmayıb —' }, ...parents], outlet.parentId || '', (value) => { outlet.parentId = value || null; helpers.commitModel('Rozetkanın qoşulması dəyişdi'); })));
        const circuits = state.model.electrical.circuits.filter((circuit) => circuit.floorId === outlet.floorId);
        body.appendChild(helpers.field('Avtomat / xətt', helpers.selectInput([{ value: '', label: '— qoşulmayıb —' }, ...circuits.map((circuit) => ({ value: circuit.id, label: circuit.name }))], outlet.circuitId || '', (value) => { outlet.circuitId = value || null; helpers.commitModel('Rozetkanın avtomatı dəyişdi'); })));
        body.appendChild(helpers.field('Nominal cərəyan, A', helpers.numberInput(outlet.ratedAmps, (value) => { outlet.ratedAmps = Math.max(1, Math.min(32, value)); helpers.commitModel('Rozetkanın həddi dəyişdi'); }, { step: 1, min: 1 })));
        const connected = [];
        forEachDevice((device, room) => { if (device.outletId === id) { connected.push(device.name + (Number(device.quantity) > 1 ? ' × ' + device.quantity : '') + ' · ' + room.name); } });
        body.insertAdjacentHTML('beforeend', `<p class="panel-hint">Qoşulan cihazlar: ${connected.length ? escapeHtml(connected.join('; ')) : 'yoxdur'}</p>`);
        body.appendChild(helpers.actionRow([['Kopyala', '', helpers.duplicate], ['Sil', 'danger', helpers.deleteSelection]]));
      }
    },
    panel: {
      label: (id) => (findPanel(id) || { name: 'Panel' }).name,
      exists: (id) => Boolean(findPanel(id)),
      bounds: (id) => building.electricBounds(id),
      modes: () => ['translate', 'rotate'],
      apply(id, result) { const panel = findPanel(id); panel.position = { x: round3(result.position.x), z: round3(result.position.z) }; panel.rotation = round3(result.rotation); },
      remove(id) { state.model.electrical.panels = state.model.electrical.panels.filter((panel) => panel.id !== id); for (const outlet of state.model.electrical.outlets) { if (outlet.parentId === id) { outlet.parentId = null; } } },
      renderProps(body, id, helpers) {
        const panel = findPanel(id);
        if (!computed) { compute(); }
        body.insertAdjacentHTML('beforeend', `<div class="spec-card"><div class="spec-power">${panel.phases === 3 ? '3 faza' : '1 faza'} · ${panel.ratedAmps} A · hədd ${escapeHtml(watts(panelCapacityW(panel)))}</div></div><h4 class="props-subtitle">Panelin yükü</h4>${loadBar(computed.electric.panels[id])}`);
        body.appendChild(helpers.field('Nominal cərəyan, A', helpers.numberInput(panel.ratedAmps, (value) => { panel.ratedAmps = Math.max(6, Math.min(400, value)); helpers.commitModel('Panelin həddi dəyişdi'); }, { step: 1, min: 6 })));
        body.appendChild(helpers.field('Faza', helpers.selectInput([{ value: '1', label: '1 faza, 230 V' }, { value: '3', label: '3 faza, 400 V' }], String(panel.phases || 1), (value) => { panel.phases = Number(value); helpers.commitModel('Panelin fazası dəyişdi'); })));
        const lines = state.model.electrical.outlets.filter((outlet) => outlet.parentId === id).map((outlet) => outlet.name + ' — ' + watts((computed.electric.outlets[outlet.id] || { loadW: 0 }).loadW));
        body.insertAdjacentHTML('beforeend', `<p class="panel-hint">Xətlər: ${lines.length ? escapeHtml(lines.join('; ')) : 'yoxdur'}</p>`);
        body.appendChild(helpers.actionRow([['+ Avtomat', '', () => {
          const number = state.model.electrical.circuits.filter((item) => item.panelId === panel.id).length + 1;
          const circuit = { id: createId('circuit'), name: panel.name + ' · QF' + number, floorId: panel.floorId, panelId: panel.id, ratedAmps: 16, voltage: 230, cable: '3×2.5 mm²', route: [] };
          state.model.electrical.circuits.push(circuit); helpers.commitModel('Yeni avtomat əlavə olundu'); core.select('circuit', circuit.id);
        }], ['Sil', 'danger', helpers.deleteSelection]]));
      }
    },
    switch: {
      label: (id) => (findSwitch(id) || { name: 'Açar' }).name,
      exists: (id) => Boolean(findSwitch(id)),
      bounds: (id) => building.electricBounds(id),
      modes: () => ['translate', 'rotate'],
      apply(id, result) { const item = findSwitch(id); item.position = { x: round3(result.position.x), z: round3(result.position.z) }; item.rotation = round3(result.rotation); },
      remove(id) { state.model.electrical.switches = state.model.electrical.switches.filter((item) => item.id !== id); forEachDevice((device) => { if (device.switchId === id) { delete device.switchId; } }); },
      renderProps(body, id, helpers) {
        const item = findSwitch(id);
        const circuits = state.model.electrical.circuits.filter((circuit) => circuit.floorId === item.floorId);
        body.appendChild(helpers.field('Avtomat / xətt', helpers.selectInput([{ value: '', label: '— qoşulmayıb —' }, ...circuits.map((circuit) => ({ value: circuit.id, label: circuit.name }))], item.circuitId || '', (value) => { item.circuitId = value || null; helpers.commitModel('Açarın xətti dəyişdi'); })));
        body.insertAdjacentHTML('beforeend', '<h4 class="props-subtitle">İdarə olunan cihazlar</h4>');
        forEachDevice((device, room, floor) => {
          if (floor.id !== item.floorId) { return; }
          const row = document.createElement('label'); row.className = 'check-row';
          const box = document.createElement('input'); box.type = 'checkbox'; box.checked = (item.controlledDeviceIds || []).includes(device.id);
          box.addEventListener('change', () => { item.controlledDeviceIds = (item.controlledDeviceIds || []).filter((value) => value !== device.id); if (box.checked) { item.controlledDeviceIds.push(device.id); device.switchId = item.id; } else if (device.switchId === item.id) { delete device.switchId; } helpers.commitModel('Açar bağlantısı dəyişdi'); });
          row.append(box, document.createTextNode(device.name + ' · ' + room.name)); body.appendChild(row);
        });
        body.appendChild(helpers.actionRow([['Sil', 'danger', helpers.deleteSelection]]));
      }
    },
    circuit: {
      label: (id) => (findCircuit(id) || { name: 'Avtomat' }).name,
      exists: (id) => Boolean(findCircuit(id)),
      modes: () => [],
      remove(id) { state.model.electrical.circuits = state.model.electrical.circuits.filter((item) => item.id !== id); forEachDevice((device) => { if (device.circuitId === id) { delete device.circuitId; } }); },
      renderProps(body, id, helpers) {
        const circuit = findCircuit(id);
        body.appendChild(helpers.field('Nominal, A', helpers.numberInput(circuit.ratedAmps || 16, (value) => { circuit.ratedAmps = Math.max(1, value); helpers.commitModel('Avtomat nominalı dəyişdi'); }, { min: 1, step: 1 })));
        body.appendChild(helpers.field('Kabel', helpers.selectInput([{ value: '3×1.5 mm²', label: '3×1.5 mm²' }, { value: '3×2.5 mm²', label: '3×2.5 mm²' }, { value: '5×4 mm²', label: '5×4 mm²' }, { value: '5×6 mm²', label: '5×6 mm²' }], circuit.cable || '3×2.5 mm²', (value) => { circuit.cable = value; helpers.commitModel('Kabel tipi dəyişdi'); })));
        body.insertAdjacentHTML('beforeend', `<p class="panel-hint">Marşrut nöqtələri: ${(circuit.route || []).length}${circuit.autoRouted ? ' · plan üzrə avtomatik çəkilib' : ''}. Əl ilə dəyişmək üçün “Kabel çək” seçin, planda nöqtələr qoyun, Esc ilə bitirin.</p>`);
        body.appendChild(helpers.actionRow([['Avtomatik yenilə', '', () => { circuit.route = []; circuit.autoRouted = true; helpers.commitModel('Kabel marşrutu plan üzrə yenidən quruldu'); }], ['Kabel çək', '', () => { circuit.autoRouted = false; routingCircuitId = circuit.id; core.setTool('cable'); }], ['Sil', 'danger', helpers.deleteSelection]]));
      }
    }
  };
  function forEachDevice(callback) {
    for (const floor of state.model.floors) { for (const room of floor.rooms) { for (const device of room.devices || []) { callback(device, room, floor); } } }
    for (const annex of state.model.annexes || []) { for (const floor of annex.floors || []) { for (const room of floor.rooms) { for (const device of room.devices || []) { callback(device, room, floor); } } } }
  }

  /* ---------- Ərazi obyektinin qidalanma mənbəyi (küçə fənəri və s.) ---------- */
  function renderSiteExtra(body, object, helpers) {
    const item = object.catalogId ? index.get(object.catalogId) : null;
    if (!item) { return; }
    if (!computed) { compute(); }
    const loadIndex = computed.loads.findIndex((load) => load.device.id === object.id);
    const annual = loadIndex >= 0 ? computed.annual[loadIndex] : null;
    const section = document.createElement('div');
    section.className = 'props-section';
    section.innerHTML = `<h4>Enerji</h4><div class="spec-card"><div class="spec-power">${escapeHtml(item.name)} · ${escapeHtml(powerLine(item))}</div><div class="spec-row"><span>İş rejimi</span><b>${escapeHtml(SCHEDULE_TEXT[item.schedule] || '')}</b></div><div class="spec-row"><span>Mənbə</span><b>${sourceBadge(item.source)}</b></div></div>${annual !== null ? `<p class="panel-hint">Təxmini illik: <b>${formatNumber(annual)} kVt·saat</b>${object.powerSource === 'city' ? ' — şəhər xəttində, binanın cəminə daxil deyil' : ''}</p>` : ''}`;
    section.appendChild(helpers.field('Qidalanma mənbəyi', helpers.selectInput([{ value: 'building', label: 'Binanın şəbəkəsi (istehlaka daxildir)' }, { value: 'city', label: 'Şəhər şəbəkəsi / dövlət xətti (cəmə daxil deyil)' }], object.powerSource || 'building', (value) => { object.powerSource = value; helpers.commitModel('Qidalanma mənbəyi: ' + (value === 'city' ? 'şəhər xətti' : 'bina şəbəkəsi')); })));
    body.appendChild(section);
  }

  /* ---------- Canlı cəmlər, Model vs sayğac, Cihaz modeli dəqiqliyi ---------- */
  function renderTotals(body) {
    fresh();
    const { summary, electric } = computed;
    const section = document.createElement('div');
    section.className = 'props-section totals';
    section.id = 'live-totals';
    const lightingShare = summary.building.installedW > 0 ? summary.building.lightingW / summary.building.installedW * 100 : 0;
    const lightingEnergyShare = summary.building.annualKwh > 0 ? summary.building.lightingKwh / summary.building.annualKwh * 100 : 0;
    const selection = state.selection;
    let scopeRow = '';
    if (selection && (selection.kind === 'room' || selection.kind === 'floor' || selection.kind === 'annex')) {
      const bucket = selection.kind === 'room' ? summary.rooms[selection.id] : selection.kind === 'floor' ? summary.floors[selection.id] : summary.annexes[selection.id];
      const label = selection.kind === 'room' ? 'Bu otaq' : selection.kind === 'floor' ? 'Bu mərtəbə' : 'Bu korpus';
      scopeRow = totalsRow(label, bucket || { installedW: 0, annualKwh: 0 }, summary.hasAnnual);
    }
    section.innerHTML = `<h4>Canlı cəm · quraşdırılmış güc</h4>
      <div class="totals-grid">
        ${totalsRow('Bina (öz şəbəkəsi)', summary.building, summary.hasAnnual, true)}
        ${scopeRow}
        ${totalsRow('Ərazi (bina şəbəkəsi)', summary.site, summary.hasAnnual)}
        ${totalsRow('Şəhər xətti (cəmə daxil deyil)', summary.city, summary.hasAnnual, false, 'city')}
      </div>
      <p class="totals-lighting">İşıqlandırmanın payı: <b>${formatNumber(lightingShare, 1)}%</b> güc${summary.hasAnnual ? ` · <b>${formatNumber(lightingEnergyShare, 1)}%</b> illik enerji` : ''}</p>
      ${electric.warnings.length ? `<p class="totals-warning">⚠ ${electric.warnings.length} xətt/panel həddə yaxındır və ya aşıb: ${escapeHtml(electric.warnings.map((warning) => (warning.kind === 'panel' ? (findPanel(warning.id) || {}).name : (findOutlet(warning.id) || {}).name) + ' ' + Math.round(warning.ratio * 100) + '%').join(', '))}</p>` : ''}`;
    body.appendChild(section);
    body.appendChild(renderModelVsMeter());
  }
  function totalsRow(label, bucket, hasAnnual, primary, extraClass) {
    return `<div class="totals-row ${primary ? 'primary' : ''} ${extraClass || ''}"><span>${escapeHtml(label)}</span><b data-total="${escapeHtml(label)}">${formatNumber(bucket.installedW / 1000, 1)} kW</b><small>${hasAnnual ? formatNumber(bucket.annualKwh) + ' kVt·saat/il' : '—'}</small></div>`;
  }
  function renderModelVsMeter() {
    const section = document.createElement('div');
    section.className = 'props-section model-meter';
    const hourly = state.analysis && state.analysis.hourly;
    if (!hourly) { section.innerHTML = '<h4>Model vs sayğac</h4><p class="panel-hint">Saatlıq sayğac datası yoxdur (analiz nəticəsi lazımdır).</p>'; return section; }
    const hourIndex = currentHourIndex();
    const context = computed.contexts.contexts[hourIndex];
    const modeledKw = computed.loads.filter((load) => load.powerSource !== 'city').reduce((sum, load) => sum + loadAtHour(load, context, { lightsOff: lightGroupsOff() }), 0) / 1000;
    const measured = Number(hourly.actual[hourIndex]);
    const difference = measured > 0 ? (modeledKw - measured) / measured * 100 : 0;
    const stamp = String(hourly.timestamp[hourIndex]);
    section.innerHTML = `<h4>Model vs sayğac · ${escapeHtml(stamp.slice(8, 10) + '.' + stamp.slice(5, 7) + '.' + stamp.slice(0, 4) + ' ' + stamp.slice(11, 16))}</h4>
      <div class="meter-compare">
        <div><span>Cihazlardan hesablanan</span><b data-modeled>${formatNumber(modeledKw, 1)} kW</b></div>
        <div><span>Sayğac (ölçülən)</span><b data-measured>${formatNumber(measured, 1)} kW</b></div>
        <div class="${Math.abs(difference) <= 15 ? 'good' : 'bad'}"><span>Fərq</span><b data-difference>${difference > 0 ? '+' : ''}${formatNumber(difference, 1)}%</b></div>
      </div>
      <p class="panel-hint">İnsan sayı ${formatNumber(hourly.occupancy ? hourly.occupancy[hourIndex] : 0)} · ${formatNumber(context.temperature, 1)} °C · günəş ${formatNumber(context.sunAltitude, 0)}°. Saat playback-dən gəlir (Mərhələ 5); seçilməyibsə ən çox insan olan saat göstərilir.</p>`;
    /* Model yükünün kateqoriyalar üzrə bölgüsü (həmin saat) — fərqin haradan gəldiyini göstərir */
    const categoryNames = Object.fromEntries(EQUIPMENT_CATALOG.categories.map((category) => [category.id, category.name]));
    categoryNames.legacy = 'Kataloqsuz cihazlar';
    const byCategory = {};
    for (const load of computed.loads) {
      if (load.powerSource === 'city') { continue; }
      const key = load.spec.lighting ? 'lighting' : load.spec.category;
      byCategory[key] = (byCategory[key] || 0) + loadAtHour(load, context, { lightsOff: lightGroupsOff() }) / 1000;
    }
    const maxBar = Math.max(measured, modeledKw, 1);
    const bars = Object.entries(byCategory).filter(([, value]) => value > 0.05).sort((first, second) => second[1] - first[1]);
    section.insertAdjacentHTML('beforeend', `<div class="category-bars">${bars.map(([key, value]) => `<div class="category-bar"><span>${escapeHtml(categoryNames[key] || key)}</span><i style="width:${(value / maxBar * 100).toFixed(1)}%"></i><b>${formatNumber(value, 1)} kW</b></div>`).join('')}<div class="category-bar meter"><span>Sayğac</span><i style="width:${(measured / maxBar * 100).toFixed(1)}%"></i><b>${formatNumber(measured, 1)} kW</b></div></div>`);
    const accuracy = document.createElement('div');
    accuracy.className = 'device-accuracy';
    accuracy.innerHTML = '<h4>Cihaz modeli dəqiqliyi</h4><p class="panel-hint">Bütün il üzrə saat-saat cihaz modeli ilə sayğac müqayisəsi. Bu, analiz mühərrikinin ML modelindən ayrı göstəricidir.</p><button type="button" class="small-button" id="accuracy-button">Hesabla (8 760 saat)</button>';
    accuracy.querySelector('#accuracy-button').addEventListener('click', () => { modeledSeries(); renderAccuracy(accuracy); });
    if (computed.metrics) { renderAccuracy(accuracy); }
    section.appendChild(accuracy);
    return section;
  }
  function renderAccuracy(container) {
    const metrics = computed.metrics;
    if (!metrics) { container.insertAdjacentHTML('beforeend', '<p class="panel-hint">Hesablamaq üçün data kifayət deyil.</p>'); return; }
    const pass = metrics.cvrmse <= 30 && Math.abs(metrics.nmbe) <= 10;
    container.innerHTML = `<h4>Cihaz modeli dəqiqliyi</h4>
      <div class="accuracy-badge ${pass ? 'pass' : 'fail'}"><b>${pass ? '✓ ASHRAE G14 saatlıq həddinə uyğundur' : '✗ Cihaz modeli hələ kalibrlənməyib'}</b>
      <span>CV(RMSE) ${formatNumber(metrics.cvrmse, 1)}% (hədd ≤ 30%) · NMBE ${formatNumber(metrics.nmbe, 1)}% (hədd ±10%)</span>
      <span>Orta: model ${formatNumber(metrics.meanModeled, 1)} kW, sayğac ${formatNumber(metrics.meanMeasured, 1)} kW · ${formatNumber(metrics.count)} saat</span></div>
      <p class="panel-hint">Fərq böyükdürsə: cihaz siyahısı natamamdır və ya iş rejimləri fərqlidir. "Avadanlıq faylından yerləşdir" qrupların illik enerjisinə görə sayları kalibrləyir.</p>`;
  }

  /* ---------- Avadanlıq faylından kalibrlənmiş nümunə dəsti ---------- */
  async function ensureCategories() {
    if (state.categories) { return state.categories; }
    try {
      const response = await fetch('../api/defaults');
      const defaults = await response.json();
      state.categories = defaults.categories && defaults.categories.categories ? defaults.categories.categories : defaults.categories;
    } catch (error) { state.categories = null; }
    return state.categories;
  }
  async function placeFromEquipmentFile(options = {}) {
    const groups = state.analysis && state.analysis.equipment;
    if (!groups || !groups.length) { if (core) { core.setStatus('Avadanlıq faylı yoxdur — əvvəlcə datanı avadanlıq faylı ilə analiz edin'); } return null; }
    const categories = await ensureCategories();
    const contexts = hourContexts();
    const calibration = calibrateEquipmentGroups(groups, EQUIPMENT_CATALOG, categories, contexts);
    placeCalibratedSet(state.model, calibration, createId);
    if (options.silent) { return calibration; }
    core.commitModel('Avadanlıq faylından nümunə dəsti yerləşdirildi');
    core.setStatus(`Nümunə dəsti: ${calibration.report.length} qrup kalibrləndi${calibration.unmatched.length ? ', ' + calibration.unmatched.length + ' uyğunlaşmadı' : ''}`);
    return calibration;
  }
  function renderCalibrationReport(body) {
    const calibration = state.model.equipmentCalibration;
    const section = document.createElement('div');
    section.className = 'props-section';
    section.innerHTML = '<h4>Avadanlıq faylı → cihazlar</h4>';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'small-button';
    button.textContent = calibration ? 'Nümunə dəstini yenidən kalibrlə' : 'Avadanlıq faylından yerləşdir (təxmini nümunə dəsti)';
    button.disabled = !(state.analysis && state.analysis.equipment && state.analysis.equipment.length);
    button.addEventListener('click', () => placeFromEquipmentFile());
    section.appendChild(button);
    if (calibration) {
      const rows = calibration.report.map((row) => `<tr><td>${escapeHtml(row.group)}<small>${escapeHtml(row.items.map((item) => item.name + ' × ' + item.count).join(', '))}</small></td><td>${formatNumber(row.fileKwh)}</td><td>${formatNumber(row.modeledKwh)}</td><td class="${Math.abs(row.differencePercent) <= 10 ? 'good' : 'bad'}">${row.differencePercent > 0 ? '+' : ''}${formatNumber(row.differencePercent, 1)}%</td></tr>`).join('');
      section.insertAdjacentHTML('beforeend', `<table class="calibration-table"><thead><tr><th>Qrup (fayldan)</th><th>Fayl, kVt·saat</th><th>Model</th><th>Fərq</th></tr></thead><tbody>${rows}</tbody></table>
        <p class="panel-hint">${escapeHtml(EQUIPMENT_CATALOG.groupTemplateNote)}</p>
        ${calibration.unmatched.length ? `<p class="totals-warning">Uyğunlaşmayan qruplar: ${escapeHtml(calibration.unmatched.map((item) => item.group + ' (' + item.reason + ')').join('; '))}</p>` : '<p class="panel-hint">Bütün qruplar kataloqa uyğunlaşdı.</p>'}`);
    } else if (button.disabled) { section.insertAdjacentHTML('beforeend', '<p class="panel-hint">Avadanlıq faylı ilə analiz nəticəsi lazımdır.</p>'); }
    body.appendChild(section);
  }

  /* ---------- Parkinq yaranında standart avadanlıq (işıq, ventilyasiya, CO sensorları) — saylar sahəyə görə, "təxmini" ---------- */
  function equipParkingFloor(floor) {
    const hall = floor.rooms.find((room) => room.typeId === 'parking');
    if (!hall) { return; }
    const area = Number(hall.area) || 1000;
    hall.devices = hall.devices || [];
    hall.devices.push(
      { id: createId('device'), name: index.get('parking-batten').name, catalogId: 'parking-batten', quantity: Math.max(4, Math.round(area / 25)), estimated: true, powerSource: 'building' },
      { id: createId('device'), name: index.get('parking-jet-fan').name, catalogId: 'parking-jet-fan', quantity: Math.max(2, Math.round(area / 500)), estimated: true, powerSource: 'building' },
      { id: createId('device'), name: index.get('co-sensor').name, catalogId: 'co-sensor', quantity: Math.max(2, Math.round(area / 400)), estimated: true, powerSource: 'building' },
      { id: createId('device'), name: index.get('exit-sign').name, catalogId: 'exit-sign', quantity: 4, estimated: true, powerSource: 'building' }
    );
    const technical = floor.rooms.find((room) => room.visualStyle === 'boiler');
    if (technical) { technical.devices = technical.devices || []; technical.devices.push({ id: createId('device'), name: index.get('parking-exhaust').name, catalogId: 'parking-exhaust', quantity: 1, estimated: true, powerSource: 'building' }, { id: createId('device'), name: index.get('jockey-pump').name, catalogId: 'jockey-pump', quantity: 1, estimated: true, powerSource: 'building' }); }
  }

  /* ---------- Kataloq paneli (sol paneldə "Kataloq" tabı) ---------- */
  function renderCatalog() {
    const body = $('#catalog-body');
    if (!body) { return; }
    const filter = ($('#catalog-search').value || '').trim().toLocaleLowerCase('az');
    body.innerHTML = '';
    for (const category of EQUIPMENT_CATALOG.categories) {
      const items = EQUIPMENT_CATALOG.items.filter((item) => item.category === category.id && (!filter || item.name.toLocaleLowerCase('az').includes(filter)));
      if (!items.length) { continue; }
      const heading = document.createElement('div');
      heading.className = 'catalog-heading';
      heading.textContent = category.name;
      body.appendChild(heading);
      for (const item of items) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'catalog-card';
        card.draggable = true;
        card.dataset.catalogId = item.id;
        card.title = 'Sürükləyib otağa və ya əraziyə buraxın; kliklə — seçilmiş otağa əlavə edin';
        card.innerHTML = `<span class="catalog-icon" aria-hidden="true">${item.icon}</span><span class="catalog-text"><b>${escapeHtml(item.name)}</b><small>${escapeHtml(powerLine(item))}</small></span>${sourceBadge(item.source)}`;
        card.addEventListener('dragstart', (event) => { event.dataTransfer.setData('text/x-catalog-id', item.id); event.dataTransfer.effectAllowed = 'copy'; });
        card.addEventListener('click', () => addCatalogItemToSelection(item.id));
        body.appendChild(card);
      }
    }
  }
  const canvas = stage.renderer.domElement;
  canvas.addEventListener('dragover', (event) => { if (state.mode === 'edit' && [...event.dataTransfer.types].includes('text/x-catalog-id')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } });
  canvas.addEventListener('drop', (event) => {
    const catalogId = event.dataTransfer.getData('text/x-catalog-id');
    if (!catalogId || state.mode !== 'edit') { return; }
    event.preventDefault();
    dropCatalogItem(catalogId, event);
  });
  function installTabs() {
    document.querySelectorAll('#left-tabs button').forEach((button) => button.addEventListener('click', () => {
      document.querySelectorAll('#left-tabs button').forEach((other) => other.classList.toggle('on', other === button));
      const catalog = button.dataset.tab === 'catalog';
      $('#tree-pane').hidden = catalog;
      $('#catalog-pane').hidden = !catalog;
      if (catalog) { renderCatalog(); }
    }));
    $('#catalog-search').addEventListener('input', renderCatalog);
  }

  /* ---------- Ağac: elektrik şəbəkəsi ---------- */
  function treeRoots({ matches }) {
    const panels = state.model.electrical.panels || [];
    const outlets = state.model.electrical.outlets || [];
    const circuits = state.model.electrical.circuits || [];
    const switches = state.model.electrical.switches || [];
    if (!panels.length && !outlets.length && !circuits.length && !switches.length) { return []; }
    const outletNode = (outlet) => ({ key: 'outlet-' + outlet.id, label: outlet.name, kind: 'outlet', id: outlet.id, meta: computed && computed.electric.outlets[outlet.id] ? Math.round(computed.electric.outlets[outlet.id].ratio * 100) + '%' : '', children: outlets.filter((child) => child.parentId === outlet.id).map(outletNode) });
    const children = panels.filter((panel) => matches(panel.name)).map((panel) => ({ key: 'panel-' + panel.id, label: panel.name, kind: 'panel', id: panel.id, meta: computed && computed.electric.panels[panel.id] ? Math.round(computed.electric.panels[panel.id].ratio * 100) + '%' : '', children: [
      ...circuits.filter((circuit) => circuit.panelId === panel.id).map((circuit) => ({ key: 'circuit-' + circuit.id, label: 'QF · ' + circuit.name, kind: 'circuit', id: circuit.id, meta: (circuit.ratedAmps || 16) + ' A · ' + (circuit.cable || ''), children: [
        ...switches.filter((item) => item.circuitId === circuit.id).map((item) => ({ key: 'switch-' + item.id, label: '⏻ ' + item.name, kind: 'switch', id: item.id, meta: (item.controlledDeviceIds || []).length + ' cihaz' })),
        ...outlets.filter((outlet) => outlet.circuitId === circuit.id).map(outletNode)
      ] })),
      ...outlets.filter((outlet) => outlet.parentId === panel.id && !outlet.circuitId).map(outletNode)
    ] }));
    const loose = outlets.filter((outlet) => !outlet.parentId || (!findPanel(outlet.parentId) && !findOutlet(outlet.parentId)));
    if (loose.length) { children.push({ key: 'outlets-loose', label: 'Panelə qoşulmayan', meta: String(loose.length), children: loose.map(outletNode) }); }
    return [{ key: 'electrical', label: 'Elektrik şəbəkəsi', icon: '⚡', meta: panels.length + ' panel · ' + circuits.length + ' avtomat · ' + switches.length + ' açar', children }];
  }
  function revealInTree(kind, id, expanded) {
    if (kind === 'device') { const found = findDevice(id); if (found && !found.annex) { expanded.add('building'); expanded.add('floor-' + found.floor.id); expanded.add('room-' + found.room.id); } }
    if (['outlet', 'panel', 'switch', 'circuit'].includes(kind)) { expanded.add('electrical'); const circuit = findCircuit(id) || findCircuit((findOutlet(id) || findSwitch(id) || {}).circuitId); if (circuit) { expanded.add('panel-' + circuit.panelId); expanded.add('circuit-' + circuit.id); } }
  }

  return {
    extensions: {
      adapters, renderTotals: (body) => { renderTotals(body); if (state.selection && state.selection.kind === 'building') { renderCalibrationReport(body); } }, renderSiteExtra, treeRoots, revealInTree,
      pickMeshes: () => [],
      handleToolClick(event, helpers) {
        if (state.tool !== 'cable' || !routingCircuitId) { return false; }
        const point = helpers.snappedGroundPoint(event);
        const circuit = findCircuit(routingCircuitId);
        if (!point || !circuit || point.floorId !== circuit.floorId) { helpers.setStatus('Kabel nöqtəsini avtomatın mərtəbəsində qoyun'); return true; }
        circuit.route = circuit.route || [];
        circuit.route.push({ x: round3(point.x), z: round3(point.z) });
        helpers.commitModel('Kabel marşrutuna nöqtə əlavə olundu');
        helpers.setStatus('Kabel: növbəti nöqtəni qoyun · Esc bitirir');
        return true;
      },
      onToolChange(tool, helpers) { if (tool === 'cable') { helpers.setStatus('Kabel: planda ardıcıl nöqtələr qoyun · Esc bitirir'); } },
      handleEscape() { if (routingCircuitId) { routingCircuitId = null; core.setTool('select'); return true; } return false; }
    },
    attach(editorCore) {
      core = editorCore;
      installTabs();
      core.on('modelChanged', () => { compute(); });
      core.on('modeChanged', () => { building.setConnectionsVisible(state.connectionsVisible !== false); });
    },
    compute, modeledSeries, currentHourIndex, placeFromEquipmentFile, equipParkingFloor, addCatalogItemToSelection, dropCatalogItem,
    get computed() { return fresh(); }, fresh, catalog: EQUIPMENT_CATALOG, index
  };
}
