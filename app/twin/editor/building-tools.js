/* Bina alətləri (Mərhələ 2): mərtəbə planını redaktəyə açmaq, divar çəkmək (klik-klik), düzbucaqlı otaq, otağı bölmək,
   qapı və pəncərə yerləşdirmək, giriş qrupu, əlavə korpus və yeraltı mərtəbələr (parkinq, texniki). Redaktor nüvəsinə genişləndirmə kimi qoşulur. */
import * as THREE from 'three';
import { DimensionLayer } from './dimensions.js';
import { formatMeters } from './snapping.js';
import {
  freezeFloorPlan, rectFromCorners, wallsForRect, isClosedLoop, roomGeometryFromLoop, splitRect, nearestWall, clampOpeningOffset, DOOR_DEFAULT, WINDOW_DEFAULT
} from './plan.js';
import { createId, createRoom, modelDimensions } from '../model.js';
import { escapeHtml } from '../story.js';

const $ = (selector) => document.querySelector(selector);
const DEGREE = Math.PI / 180;
const round3 = (value) => Math.round(value * 1000) / 1000;

export function createBuildingTools(api) {
  const { state, stage, building } = api;
  let core = null;
  let drawing = null;
  const preview = new DimensionLayer(stage.scene, 'dimension-tag emphasis');
  const marker = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.34, 24), new THREE.MeshBasicMaterial({ color: '#ff7a00', depthTest: false, transparent: true, side: THREE.DoubleSide }));
  marker.rotation.x = -Math.PI / 2;
  marker.renderOrder = 30;
  marker.visible = false;
  stage.scene.add(marker);
  const openingGhost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.5), new THREE.MeshBasicMaterial({ color: '#ff7a00', transparent: true, opacity: 0.45, depthTest: false }));
  openingGhost.renderOrder = 31;
  openingGhost.visible = false;
  stage.scene.add(openingGhost);
  const hooks = { undergroundCreated: [] };

  /* ---------- Köməkçilər ---------- */
  function dims() { return modelDimensions(state.model.building); }
  function floorById(floorId) { return state.model.floors.find((floor) => floor.id === floorId) || null; }
  function findWall(wallId) {
    for (const floor of state.model.floors) { const wall = floor.plan && floor.plan.walls.find((item) => item.id === wallId); if (wall) { return { floor, wall }; } }
    return null;
  }
  function findOpening(openingId) {
    for (const floor of state.model.floors) {
      const opening = floor.plan && (floor.plan.openings || []).find((item) => item.id === openingId);
      if (opening) { return { floor, opening, wall: floor.plan.walls.find((item) => item.id === opening.wallId) }; }
    }
    return null;
  }
  function findAnnex(annexId) { return (state.model.annexes || []).find((annex) => annex.id === annexId) || null; }
  function wallLength(wall) { return Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1); }

  /* Plan alətləri mərtəbə görünüşündə işləyir: seçilmiş (yoxdursa giriş) mərtəbə açılır və planı yoxdursa "dondurulur" */
  function ensurePlanFloor() {
    let index = state.viewMode === 'floor' ? state.selectedFloorIndex : -1;
    if (index < 0 && state.selection && state.selection.kind === 'room') { const entry = building.roomEntries.get(state.selection.id); if (entry) { index = entry.floorIndex; } }
    if (index < 0) { index = Math.max(0, state.model.floors.findIndex((floor) => floor.kind === 'ground')); }
    const floor = state.model.floors[index];
    if (floor.kind === 'roof') { core.setStatus('Dam mərtəbəsində divar çəkilmir — başqa mərtəbə seçin'); }
    if (state.viewMode !== 'floor' || state.selectedFloorIndex !== index) { state.selectedFloorIndex = index; api.setViewMode('floor'); }
    if (!floor.plan) {
      freezeFloorPlan(floor, dims(), createId);
      core.commitModel('Plan redaktəyə açıldı: ' + floor.name);
    }
    return floor;
  }
  function freezeFloor(floor) {
    if (floor.plan) { return; }
    freezeFloorPlan(floor, dims(), createId);
    core.commitModel('Plan redaktəyə açıldı: ' + floor.name);
  }
  function unfreezeFloor(floor) {
    delete floor.plan;
    for (const room of floor.rooms) { delete room.rect; delete room.polygon; }
    core.commitModel('Avtomatik düzülüşə qaytarıldı: ' + floor.name);
  }

  /* ---------- Alətlər ---------- */
  const TOOL_HINTS = {
    wall: 'Divar: nöqtələri klikləyin · ilk nöqtəyə qayıdanda kontur qapanır və otaq yaranır · Enter / cüt klik — bitir · Shift — ox kilidi · Alt — snapsız · Esc — ləğv',
    'room-rect': 'Otaq: birinci küncü, sonra qarşı küncü klikləyin — 4 divar və otaq yaranır',
    door: 'Qapı: divarın üzərinə klikləyin (kursor divara yapışır)',
    window: 'Pəncərə: divarın üzərinə klikləyin (kursor divara yapışır)'
  };
  function onToolChange(tool, { setStatus }) {
    resetDrawing();
    if (TOOL_HINTS[tool]) {
      ensurePlanFloor();
      setStatus(TOOL_HINTS[tool]);
      drawing = { tool, points: [] };
    }
  }
  function resetDrawing() {
    drawing = null;
    preview.clear();
    marker.visible = false;
    openingGhost.visible = false;
  }
  function currentFloor() { return state.viewMode === 'floor' && state.selectedFloorIndex >= 0 ? state.model.floors[state.selectedFloorIndex] : null; }

  function handleToolClick(event, context) {
    if (!drawing) { return false; }
    const floor = currentFloor();
    if (!floor || !floor.plan) { ensurePlanFloor(); return true; }
    const last = drawing.points[drawing.points.length - 1];
    const point = context.snappedGroundPoint(event, last);
    if (!point) { return true; }
    if (drawing.tool === 'wall') {
      if (last && Math.hypot(point.x - last.x, point.z - last.z) < 0.05) { finishWalls(false); return true; }
      if (drawing.points.length >= 3 && Math.hypot(point.x - drawing.points[0].x, point.z - drawing.points[0].z) <= 0.35) {
        drawing.points.push({ ...drawing.points[0] });
        finishWalls(true);
        return true;
      }
      drawing.points.push(point);
      core.setStatus(`Divar: ${drawing.points.length} nöqtə · Enter — bitir · ilk nöqtəyə klik — otaq yarat`);
      return true;
    }
    if (drawing.tool === 'room-rect') {
      if (!last) { drawing.points.push(point); core.setStatus('Otaq: qarşı küncü klikləyin'); return true; }
      const rect = rectFromCorners(last, point);
      drawing.points = [];
      if (rect.width < 1 || rect.depth < 1) { core.setStatus('Otaq çox kiçikdir (ən azı 1 × 1 m)'); return true; }
      createRectRoom(floor, rect);
      return true;
    }
    if (drawing.tool === 'door' || drawing.tool === 'window') {
      const raw = context.pointOnGround(event);
      const hit = raw && nearestWall(raw, floor.plan.walls, 1.2);
      if (!hit) { core.setStatus('Divara daha yaxın klikləyin'); return true; }
      const defaults = drawing.tool === 'door' ? DOOR_DEFAULT : WINDOW_DEFAULT;
      const width = Math.min(defaults.width, hit.length - 0.2);
      const opening = { id: createId('opening'), wallId: hit.wall.id, kind: drawing.tool, offset: clampOpeningOffset(Math.round(hit.offset / 0.1) * 0.1, width, hit.length), width: round3(width), height: defaults.height, sill: defaults.sill };
      floor.plan.openings = floor.plan.openings || [];
      floor.plan.openings.push(opening);
      core.commitModel((drawing.tool === 'door' ? 'Qapı' : 'Pəncərə') + ' əlavə olundu');
      return true;
    }
    return false;
  }
  function handleToolHover(event, context) {
    if (!drawing) { return false; }
    const floor = currentFloor();
    if (!floor || !floor.plan) { return true; }
    const last = drawing.points[drawing.points.length - 1];
    if (drawing.tool === 'door' || drawing.tool === 'window') {
      const raw = context.pointOnGround(event);
      const hit = raw && nearestWall(raw, floor.plan.walls, 1.2);
      openingGhost.visible = Boolean(hit);
      if (hit) {
        const defaults = drawing.tool === 'door' ? DOOR_DEFAULT : WINDOW_DEFAULT;
        const offset = clampOpeningOffset(hit.offset, defaults.width, hit.length);
        const x = hit.wall.x1 + (hit.wall.x2 - hit.wall.x1) * offset / hit.length;
        const z = hit.wall.z1 + (hit.wall.z2 - hit.wall.z1) * offset / hit.length;
        openingGhost.position.set(x, raw.y + defaults.sill + defaults.height / 2, z);
        openingGhost.rotation.set(0, -Math.atan2(hit.wall.z2 - hit.wall.z1, hit.wall.x2 - hit.wall.x1), 0);
        openingGhost.scale.set(defaults.width, defaults.height, 1);
      }
      return true;
    }
    const point = context.snappedGroundPoint(event, last);
    if (!point) { return true; }
    marker.visible = true;
    marker.position.set(point.x, point.y + 0.05, point.z);
    marker.material.color.set(point.kind === 'grid' ? '#0a5bd3' : point.kind === 'none' ? '#888888' : '#ff7a00');
    const items = [];
    const y = point.y + 0.08;
    if (drawing.tool === 'wall') {
      for (let index = 1; index < drawing.points.length; index += 1) { items.push({ from: { ...drawing.points[index - 1], y }, to: { ...drawing.points[index], y } }); }
      if (last) { items.push({ from: { ...last, y }, to: { x: point.x, y, z: point.z }, emphasis: true }); }
    } else if (drawing.tool === 'room-rect' && last) {
      const rect = rectFromCorners(last, point);
      const corners = [[rect.x - rect.width / 2, rect.z - rect.depth / 2], [rect.x + rect.width / 2, rect.z - rect.depth / 2], [rect.x + rect.width / 2, rect.z + rect.depth / 2], [rect.x - rect.width / 2, rect.z + rect.depth / 2]];
      for (let index = 0; index < 4; index += 1) {
        const [x1, z1] = corners[index]; const [x2, z2] = corners[(index + 1) % 4];
        items.push({ from: { x: x1, y, z: z1 }, to: { x: x2, y, z: z2 }, emphasis: index < 2 });
      }
      core.setStatus(`Otaq: ${formatMeters(rect.width)} × ${formatMeters(rect.depth)} = ${(Math.round(rect.width * rect.depth * 10) / 10).toString().replace('.', ',')} m²`);
    }
    preview.show(items);
    return true;
  }
  function finishWalls(closed) {
    const floor = currentFloor();
    const points = drawing ? drawing.points : [];
    if (!floor || points.length < 2) { resetDrawing(); drawing = { tool: 'wall', points: [] }; core.setStatus(TOOL_HINTS.wall); return; }
    const created = [];
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1]; const end = points[index];
      if (Math.hypot(end.x - start.x, end.z - start.z) < 0.1) { continue; }
      created.push({ id: createId('wall'), x1: round3(start.x), z1: round3(start.z), x2: round3(end.x), z2: round3(end.z), thickness: 0.14 });
    }
    floor.plan.walls.push(...created);
    let label = created.length + ' divar çəkildi';
    let newRoom = null;
    if (closed && isClosedLoop(points)) {
      const geometry = roomGeometryFromLoop(points);
      newRoom = createRoom('Yeni otaq', 'cabinet', Math.max(geometry.area, 1), 0, { rect: geometry.rect, visualStyle: 'cabinet' });
      newRoom.area = Math.round(geometry.area * 10) / 10;
      if (geometry.polygon) { newRoom.polygon = geometry.polygon; }
      floor.rooms.push(newRoom);
      label += ' və otaq yarandı (' + newRoom.area.toString().replace('.', ',') + ' m²)';
    }
    drawing = { tool: 'wall', points: [] };
    preview.clear();
    core.commitModel(label);
    if (newRoom) { core.select('room', newRoom.id); }
    core.setStatus(label + ' · yeni divar üçün davam edin və ya Esc');
  }
  function createRectRoom(floor, rect) {
    const walls = wallsForRect(rect, floor.plan.walls, createId);
    floor.plan.walls.push(...walls);
    const area = Math.round(rect.width * rect.depth * 10) / 10;
    const room = createRoom('Yeni otaq', 'cabinet', area, 0, { rect, visualStyle: 'cabinet' });
    room.area = area;
    floor.rooms.push(room);
    preview.clear();
    core.commitModel('Otaq yaradıldı: ' + area.toString().replace('.', ',') + ' m²');
    core.select('room', room.id);
    drawing = { tool: 'room-rect', points: [] };
  }
  function splitRoom(roomId, orientation) {
    const found = findRoomWithFloor(roomId);
    if (!found) { return; }
    const { floor, room } = found;
    if (!floor.plan) { freezeFloorPlan(floor, dims(), createId); }
    const rect = room.rect;
    const parts = splitRect(rect, orientation);
    const wall = { id: createId('wall'), ...parts.wall, thickness: 0.14 };
    floor.plan.walls.push(wall);
    floor.plan.openings = floor.plan.openings || [];
    const length = wallLength(wall);
    if (length >= 2) { floor.plan.openings.push({ id: createId('opening'), wallId: wall.id, kind: 'door', offset: round3(length / 2), ...DOOR_DEFAULT }); }
    room.rect = parts.first;
    room.area = Math.round(parts.first.width * parts.first.depth * 10) / 10;
    const copy = JSON.parse(JSON.stringify(room));
    copy.id = createId('room');
    copy.name = room.name + ' (2)';
    copy.findingIds = [];
    copy.devices = [];
    copy.rect = parts.second;
    copy.area = Math.round(parts.second.width * parts.second.depth * 10) / 10;
    copy.people = 0;
    floor.rooms.push(copy);
    core.commitModel('Otaq bölündü: ' + room.name);
    core.select('room', room.id);
  }
  function findRoomWithFloor(roomId) {
    for (const floor of state.model.floors) { const room = floor.rooms.find((item) => item.id === roomId); if (room) { return { floor, room }; } }
    return null;
  }

  /* ---------- Mərtəbələr: yerüstü, yeraltı (parkinq / texniki) ---------- */
  function addUndergroundFloor(kind) {
    const count = state.model.floors.filter((floor) => floor.underground).length;
    if (count >= 3) { core.setStatus('Ən çox 3 yeraltı mərtəbə (−1, −2, −3)'); return null; }
    const number = count + 1;
    const { width, depth } = dims();
    const usable = (width - 12) * (depth - 2);
    const rooms = kind === 'parking'
      ? [createRoom('Parkinq zalı', 'parking', usable * 0.86, 0, { visualStyle: 'parking' }), createRoom('Nasos və ventilyasiya otağı', 'technical', usable * 0.08, 0, { visualStyle: 'boiler' }), createRoom('Elektrik otağı', 'technical', usable * 0.06, 0, { visualStyle: 'electrical' })]
      : [createRoom('Texniki otaq', 'technical', usable * 0.4, 0, { visualStyle: 'electrical' }), createRoom('Su anbarı və nasoslar', 'technical', usable * 0.3, 0, { visualStyle: 'boiler' }), createRoom('Anbar', 'corridor', usable * 0.3, 0, { visualStyle: 'storage' })];
    const floor = { id: createId('floor'), name: `−${number} mərtəbə · ${kind === 'parking' ? 'Parkinq' : 'Texniki'}`, shortName: '−' + number, kind: kind === 'parking' ? 'parking' : 'basement', underground: true, rooms };
    state.model.floors.unshift(floor);
    if (kind === 'parking' && !state.model.site.objects.some((object) => object.type === 'parkingRamp')) {
      const rampLength = 24;
      const x = width / 2 + rampLength / 2 + 0.5;
      const z = -depth / 2 + 6;
      state.model.site.objects.push({ id: createId('site'), type: 'parkingRamp', x: round3(x), z: round3(z), rotation: Math.PI, scale: 1, props: { width: rampLength, depth: 7 } });
      state.model.site.objects.push({ id: createId('site'), type: 'barrier', x: round3(x + rampLength / 2 + 2), z: round3(z), rotation: Math.PI / 2, scale: 1, powerSource: 'building', catalogId: 'barrier-gate' });
    }
    for (const hook of hooks.undergroundCreated) { hook(floor, kind); }
    core.commitModel(floor.name + ' əlavə olundu');
    const index = state.model.floors.findIndex((item) => item.id === floor.id);
    state.selectedFloorIndex = index;
    api.setViewMode('floor');
    core.select('floor', floor.id);
    return floor;
  }
  function addAboveFloor() {
    const floors = state.model.floors;
    const roofIndex = floors.findIndex((floor) => floor.kind === 'roof');
    const number = floors.filter((floor) => !floor.underground && floor.kind !== 'roof' && floor.kind !== 'basement').length + 1;
    const floor = { id: createId('floor'), name: number + '-ci mərtəbə', shortName: String(number), kind: 'office', rooms: [createRoom('Açıq ofis', 'open-office', 900, 60), createRoom('Kabinetlər', 'cabinet', 300, 8), createRoom('Dəhliz / WC', 'corridor', 250, 0)] };
    if (roofIndex >= 0) { floors.splice(roofIndex, 0, floor); } else { floors.push(floor); }
    core.commitModel(floor.name + ' əlavə olundu');
    core.select('floor', floor.id);
  }

  /* ---------- Korpus ---------- */
  function addAnnex() {
    const { width, depth } = dims();
    const annexWidth = 24; const annexDepth = 16;
    const annex = {
      id: createId('annex'), name: 'B korpusu', offset: { x: round3(-(width / 2 + annexWidth / 2 + 8)), z: round3(-depth / 2 + annexDepth / 2) }, rotation: 0,
      footprintWidth: annexWidth, footprintDepth: annexDepth, link: { enabled: true, width: 4 },
      floors: [0, 1, 2].map((index) => ({ id: createId('floor'), name: (index + 1) + '-ci mərtəbə', shortName: String(index + 1), kind: 'office', rooms: [createRoom('Ofis', 'open-office', 220, 20), createRoom('Kabinetlər', 'cabinet', 90, 4), createRoom('Dəhliz / WC', 'corridor', 60, 0)] }))
    };
    state.model.annexes.push(annex);
    core.commitModel(annex.name + ' əlavə olundu');
    core.select('annex', annex.id, { focus: true });
  }

  /* ---------- Adapterlər (seçim, transform, silmə) ---------- */
  const adapters = {
    wall: {
      label: () => 'Divar',
      exists: (id) => Boolean(findWall(id)),
      bounds: (id) => building.entityBounds('wall', id),
      modes: () => ['translate', 'rotate'],
      apply(id, result) {
        const { wall } = findWall(id);
        const centerX = (wall.x1 + wall.x2) / 2; const centerZ = (wall.z1 + wall.z2) / 2;
        const length = wallLength(wall);
        const angle = -result.rotation;
        const newCenterX = result.position.x; const newCenterZ = result.position.z;
        void centerX; void centerZ;
        wall.x1 = round3(newCenterX - Math.cos(angle) * length / 2); wall.z1 = round3(newCenterZ - Math.sin(angle) * length / 2);
        wall.x2 = round3(newCenterX + Math.cos(angle) * length / 2); wall.z2 = round3(newCenterZ + Math.sin(angle) * length / 2);
      },
      remove(id) {
        const { floor } = findWall(id);
        floor.plan.walls = floor.plan.walls.filter((wall) => wall.id !== id);
        floor.plan.openings = (floor.plan.openings || []).filter((opening) => opening.wallId !== id);
      },
      copy(id) { const { floor, wall } = findWall(id); return { floorId: floor.id, wall: { ...wall } }; },
      paste(data) {
        const floor = floorById(data.floorId);
        const wall = { ...data.wall, id: createId('wall'), x1: data.wall.x1 + 1, x2: data.wall.x2 + 1, z1: data.wall.z1 + 1, z2: data.wall.z2 + 1 };
        floor.plan.walls.push(wall);
        return wall.id;
      },
      renderProps(body, id, helpers) {
        const { floor, wall } = findWall(id);
        const length = wallLength(wall);
        body.insertAdjacentHTML('beforeend', `<p class="props-big">${escapeHtml(formatMeters(length))}</p><p class="panel-hint">${escapeHtml(floor.name)} · qalınlıq ${escapeHtml(formatMeters(Number(wall.thickness) || 0.14))}</p>`);
        body.appendChild(helpers.field('Uzunluq, m', helpers.numberInput(round3(length), (value) => {
          const scale = Math.max(0.2, value) / length;
          wall.x2 = round3(wall.x1 + (wall.x2 - wall.x1) * scale); wall.z2 = round3(wall.z1 + (wall.z2 - wall.z1) * scale);
          helpers.commitModel('Divarın uzunluğu dəyişdi');
        }, { step: 0.1, min: 0.2 })));
        body.appendChild(helpers.field('Qalınlıq, m', helpers.numberInput(Number(wall.thickness) || 0.14, (value) => { wall.thickness = Math.max(0.05, Math.min(1, value)); helpers.commitModel('Divarın qalınlığı dəyişdi'); }, { step: 0.02, min: 0.05 })));
        body.appendChild(helpers.actionRow([
          ['＋ Qapı ortaya', '', () => addOpeningToWall(floor, wall, 'door')],
          ['＋ Pəncərə ortaya', '', () => addOpeningToWall(floor, wall, 'window')],
          ['Sil', 'danger', helpers.deleteSelection]
        ]));
      }
    },
    opening: {
      label: (id) => { const found = findOpening(id); return found && found.opening.kind === 'window' ? 'Pəncərə' : 'Qapı'; },
      exists: (id) => Boolean(findOpening(id)),
      bounds: (id) => building.entityBounds('opening', id),
      modes: () => ['translate'],
      lockY: true,
      apply(id, result) {
        const { opening, wall } = findOpening(id);
        const length = wallLength(wall);
        const t = ((result.position.x - wall.x1) * (wall.x2 - wall.x1) + (result.position.z - wall.z1) * (wall.z2 - wall.z1)) / (length * length);
        opening.offset = clampOpeningOffset(t * length, opening.width, length);
      },
      remove(id) { const { floor } = findOpening(id); floor.plan.openings = floor.plan.openings.filter((opening) => opening.id !== id); },
      renderProps(body, id, helpers) {
        const { opening, wall } = findOpening(id);
        const length = wallLength(wall);
        body.appendChild(helpers.field('Növ', helpers.selectInput([{ value: 'door', label: 'Qapı' }, { value: 'window', label: 'Pəncərə' }], opening.kind, (value) => {
          opening.kind = value; const defaults = value === 'door' ? DOOR_DEFAULT : WINDOW_DEFAULT; opening.height = defaults.height; opening.sill = defaults.sill; helpers.commitModel('Açırımın növü dəyişdi');
        })));
        body.appendChild(helpers.field('En, m', helpers.numberInput(opening.width, (value) => { opening.width = Math.max(0.4, Math.min(length - 0.1, value)); opening.offset = clampOpeningOffset(opening.offset, opening.width, length); helpers.commitModel('Açırımın eni dəyişdi'); }, { step: 0.1, min: 0.4 })));
        body.appendChild(helpers.field('Hündürlük, m', helpers.numberInput(opening.height, (value) => { opening.height = Math.max(0.4, Math.min(3, value)); helpers.commitModel('Açırımın hündürlüyü dəyişdi'); }, { step: 0.1, min: 0.4 })));
        if (opening.kind === 'window') { body.appendChild(helpers.field('Altlıq (döşəmədən), m', helpers.numberInput(opening.sill, (value) => { opening.sill = Math.max(0, Math.min(2, value)); helpers.commitModel('Pəncərənin altlığı dəyişdi'); }, { step: 0.1, min: 0 }))); }
        body.appendChild(helpers.field('Divar boyu mövqe, m', helpers.numberInput(round3(opening.offset), (value) => { opening.offset = clampOpeningOffset(value, opening.width, length); helpers.commitModel('Açırım köçürüldü'); }, { step: 0.1 })));
        body.appendChild(helpers.actionRow([['Sil', 'danger', helpers.deleteSelection]]));
      }
    },
    annex: {
      label: (id) => (findAnnex(id) || { name: 'Korpus' }).name,
      exists: (id) => Boolean(findAnnex(id)),
      bounds(id) {
        const annex = findAnnex(id);
        if (!annex) { return null; }
        const height = Math.max(annex.floors.length, 1) * dims().floorHeight;
        return { center: new THREE.Vector3(annex.offset.x, height / 2, annex.offset.z), size: new THREE.Vector3(annex.footprintWidth, height, annex.footprintDepth), rotation: Number(annex.rotation) || 0 };
      },
      modes: () => ['translate', 'rotate', 'scale'],
      uniformScale: false,
      apply(id, result) {
        const annex = findAnnex(id);
        annex.offset = { x: round3(result.position.x), z: round3(result.position.z) };
        annex.rotation = round3(result.rotation);
        annex.footprintWidth = round3(Math.max(6, annex.footprintWidth * result.scale.x));
        annex.footprintDepth = round3(Math.max(6, annex.footprintDepth * result.scale.z));
      },
      remove(id) { state.model.annexes = state.model.annexes.filter((annex) => annex.id !== id); },
      renderProps(body, id, helpers) {
        const annex = findAnnex(id);
        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.value = annex.name;
        nameInput.addEventListener('change', () => { annex.name = nameInput.value; helpers.commitModel('Korpusun adı dəyişdi'); });
        body.appendChild(helpers.field('Ad', nameInput));
        body.appendChild(helpers.field('En (X), m', helpers.numberInput(annex.footprintWidth, (value) => { annex.footprintWidth = Math.max(6, value); helpers.commitModel('Korpusun ölçüsü dəyişdi'); }, { step: 1, min: 6 })));
        body.appendChild(helpers.field('Uzunluq (Z), m', helpers.numberInput(annex.footprintDepth, (value) => { annex.footprintDepth = Math.max(6, value); helpers.commitModel('Korpusun ölçüsü dəyişdi'); }, { step: 1, min: 6 })));
        body.appendChild(helpers.field('Mərtəbə sayı', helpers.numberInput(annex.floors.length, (value) => {
          const target = Math.max(1, Math.min(12, Math.round(value)));
          while (annex.floors.length < target) { const number = annex.floors.length + 1; annex.floors.push({ id: createId('floor'), name: number + '-ci mərtəbə', shortName: String(number), kind: 'office', rooms: [createRoom('Ofis', 'open-office', 220, 20), createRoom('Dəhliz / WC', 'corridor', 60, 0)] }); }
          annex.floors.length = target;
          helpers.commitModel('Korpusun mərtəbə sayı: ' + target);
        }, { step: 1, min: 1, max: 12 })));
        body.appendChild(helpers.field('Əsas binaya keçid', helpers.selectInput([{ value: 'on', label: 'Şüşə keçidlə birləşdirilib' }, { value: 'off', label: 'Ayrıca bina' }], annex.link && annex.link.enabled !== false ? 'on' : 'off', (value) => { annex.link = { ...(annex.link || {}), enabled: value === 'on', width: (annex.link && annex.link.width) || 4 }; helpers.commitModel('Keçid dəyişdi'); })));
        body.insertAdjacentHTML('beforeend', '<p class="panel-hint">Korpusu 3D-də köçürün (W), fırladın (E) və ya ölçüsünü dəyişin (S). Keçid ən yaxın tərəfdən avtomatik qurulur.</p>');
        body.appendChild(helpers.actionRow([['Kopyala', '', helpers.duplicate], ['Sil', 'danger', helpers.deleteSelection]]));
      },
      copy(id) { return JSON.parse(JSON.stringify(findAnnex(id))); },
      paste(data) {
        const copy = JSON.parse(JSON.stringify(data));
        copy.id = createId('annex');
        copy.name = data.name + ' (kopya)';
        copy.offset = { x: data.offset.x - data.footprintWidth - 6, z: data.offset.z };
        for (const floor of copy.floors) { floor.id = createId('floor'); for (const room of floor.rooms) { room.id = createId('room'); room.findingIds = []; } }
        state.model.annexes.push(copy);
        return copy.id;
      }
    },
    entrance: {
      label: () => 'Əsas giriş',
      exists: () => true,
      bounds() {
        const entrance = building.entranceSettings();
        const { depth, floorHeight } = dims();
        const pickDepth = (entrance.canopy ? entrance.canopyDepth : 2) + 8;
        return { center: new THREE.Vector3(entrance.x, floorHeight * 1.5, depth / 2 + pickDepth / 2), size: new THREE.Vector3(entrance.width + 4, floorHeight, pickDepth), rotation: 0 };
      },
      modes: () => ['translate'],
      apply(id, result) {
        const entrance = state.model.building.entrance;
        const { width } = dims();
        entrance.x = round3(Math.max(-width / 2 + entrance.width / 2 + 3, Math.min(width / 2 - entrance.width / 2 - 3, result.position.x)));
      },
      renderProps(body, id, helpers) {
        const entrance = state.model.building.entrance;
        const check = (label, key) => helpers.field(label, helpers.selectInput([{ value: 'on', label: 'Var' }, { value: 'off', label: 'Yoxdur' }], entrance[key] === false ? 'off' : 'on', (value) => { entrance[key] = value === 'on'; helpers.commitModel('Giriş: ' + label.toLocaleLowerCase('az')); }));
        body.appendChild(helpers.field('Girişin eni, m', helpers.numberInput(entrance.width, (value) => { entrance.width = Math.max(4, Math.min(30, value)); helpers.commitModel('Girişin eni dəyişdi'); }, { step: 1, min: 4 })));
        body.appendChild(helpers.field('Qapı tayı sayı', helpers.numberInput(entrance.doors, (value) => { entrance.doors = Math.max(1, Math.min(8, Math.round(value))); helpers.commitModel('Qapı sayı dəyişdi'); }, { step: 1, min: 1, max: 8 })));
        body.appendChild(check('Kanopi (sayəban)', 'canopy'));
        body.appendChild(helpers.field('Kanopinin dərinliyi, m', helpers.numberInput(entrance.canopyDepth, (value) => { entrance.canopyDepth = Math.max(2, Math.min(14, value)); helpers.commitModel('Kanopi dəyişdi'); }, { step: 0.5, min: 2 })));
        body.appendChild(check('Pilləkən', 'stairs'));
        body.appendChild(check('Pandus (əlilliyi olan şəxslər üçün, 1:12)', 'ramp'));
        body.appendChild(check('Hava pərdəsi (qapı üstündə)', 'airCurtain'));
        body.insertAdjacentHTML('beforeend', '<p class="panel-hint">Girişi fasad boyu köçürmək üçün W ilə dartın.</p>');
      }
    }
  };

  /* ---------- Otaq: plan rejimində köçürülür və ölçüsü dəyişir; bölmə düymələri ---------- */
  function roomModes(roomId) {
    const found = findRoomWithFloor(roomId);
    return found && found.floor.plan && found.room.rect ? ['translate', 'scale'] : [];
  }
  function applyRoomTransform(roomId, result) {
    const found = findRoomWithFloor(roomId);
    if (!found || !found.room.rect) { return; }
    const rect = found.room.rect;
    rect.x = round3(result.position.x);
    rect.z = round3(result.position.z);
    rect.width = round3(Math.max(1, rect.width * result.scale.x));
    rect.depth = round3(Math.max(1, rect.depth * result.scale.z));
    found.room.area = Math.round(rect.width * rect.depth * 10) / 10;
  }
  function renderRoomExtra(body, { floor, room }) {
    if (!floor.plan) {
      const hint = document.createElement('div');
      hint.className = 'props-section';
      hint.innerHTML = '<p class="panel-hint">Bu mərtəbənin otaqları avtomatik düzülür. Otağı köçürmək, divar və qapı çəkmək üçün planı redaktəyə açın — görünüş dəyişmir.</p>';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'small-button';
      button.textContent = 'Planı redaktəyə aç';
      button.addEventListener('click', () => freezeFloor(floor));
      hint.appendChild(button);
      body.appendChild(hint);
      return;
    }
    const section = document.createElement('div');
    section.className = 'props-section';
    section.innerHTML = `<h4>Plan</h4><p class="panel-hint">${room.rect ? `${formatMeters(room.rect.width)} × ${formatMeters(room.rect.depth)} · W — köçür, S — ölçü` : 'Otağın həndəsəsi yoxdur'}</p>`;
    const row = document.createElement('div');
    row.className = 'button-row';
    for (const [label, orientation] of [['Böl ⇆ (sol/sağ)', 'vertical'], ['Böl ⇅ (ön/arxa)', 'horizontal']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'small-button';
      button.textContent = label;
      button.disabled = !room.rect;
      button.addEventListener('click', () => splitRoom(room.id, orientation));
      row.appendChild(button);
    }
    section.appendChild(row);
    body.appendChild(section);
  }
  function addOpeningToWall(floor, wall, kind) {
    const length = wallLength(wall);
    const defaults = kind === 'door' ? DOOR_DEFAULT : WINDOW_DEFAULT;
    if (length < defaults.width + 0.2) { core.setStatus('Divar bu açırım üçün qısadır'); return; }
    floor.plan.openings = floor.plan.openings || [];
    const opening = { id: createId('opening'), wallId: wall.id, kind, offset: round3(length / 2), ...defaults };
    floor.plan.openings.push(opening);
    core.commitModel(kind === 'door' ? 'Qapı əlavə olundu' : 'Pəncərə əlavə olundu');
    core.select('opening', opening.id);
  }

  /* ---------- Ağac, menyu, alət düymələri ---------- */
  function treeRoots({ matches }) {
    const roots = [{ key: 'entrance', label: 'Əsas giriş', icon: '🚪', kind: 'entrance', id: 'entrance', meta: state.model.building.entrance.ramp !== false ? 'pandus var' : '' }];
    const annexes = (state.model.annexes || []).filter((annex) => matches(annex.name));
    if (annexes.length) {
      roots.push({ key: 'annexes', label: 'Korpuslar', icon: '🏬', meta: String(annexes.length), children: annexes.map((annex) => ({ key: 'annex-' + annex.id, label: annex.name, kind: 'annex', id: annex.id, meta: annex.floors.length + ' mərtəbə' })) });
    }
    return roots;
  }
  function addMenuSections() {
    return [{
      title: 'Bina',
      items: [
        { label: '＋ Yerüstü mərtəbə', action: addAboveFloor },
        { label: '＋ Yeraltı mərtəbə — parkinq (−1, −2, −3)', action: () => addUndergroundFloor('parking') },
        { label: '＋ Yeraltı mərtəbə — texniki', action: () => addUndergroundFloor('technical') },
        { label: '＋ Əlavə korpus (keçidlə birləşir)', action: addAnnex },
        { label: 'Əsas girişi redaktə et', action: () => core.select('entrance', 'entrance', {}) }
      ]
    }];
  }
  function installToolButtons() {
    const slot = $('#edit-tool-slot');
    slot.innerHTML = `<span class="divider"></span><div class="segmented" role="group" aria-label="Plan alətləri">
      <button data-tool="wall" title="Divar çək (A)"><span class="tool-icon">▭</span><span class="tool-label">Divar</span></button>
      <button data-tool="room-rect" title="Düzbucaqlı otaq (O)"><span class="tool-icon">⬚</span><span class="tool-label">Otaq</span></button>
      <button data-tool="door" title="Qapı (Q)"><span class="tool-icon">🚪</span><span class="tool-label">Qapı</span></button>
      <button data-tool="window" title="Pəncərə (I)"><span class="tool-icon">🪟</span><span class="tool-label">Pəncərə</span></button></div>`;
    slot.querySelectorAll('[data-tool]').forEach((button) => button.addEventListener('click', () => core.setTool(button.dataset.tool)));
  }
  function handleKey(key, event, { setTool }) {
    if (key === 'a') { setTool('wall'); return true; }
    if (key === 'o') { setTool('room-rect'); return true; }
    if (key === 'q') { setTool('door'); return true; }
    if (key === 'i') { setTool('window'); return true; }
    if (key === 'enter' && drawing && drawing.tool === 'wall') { finishWalls(false); return true; }
    return false;
  }
  function handleEscape() {
    if (!drawing) { return false; }
    if (drawing.points.length) {
      if (drawing.tool === 'wall' && drawing.points.length >= 2) { finishWalls(false); return true; }
      drawing.points = []; preview.clear(); core.setStatus(TOOL_HINTS[drawing.tool]); return true;
    }
    resetDrawing();
    core.setTool('translate');
    return true;
  }
  /* Açıq mərtəbənin plan divarları da snapping üçün (core onları floor.plan-dan özü götürür) */
  function pickMeshes() {
    return (building.entityPickMeshes || []).filter((mesh) => {
      if (mesh.userData.floorIndex === undefined) { return true; }
      const floorEntry = building.floors[mesh.userData.floorIndex];
      return floorEntry && floorEntry.group.visible && !floorEntry.liftAway && !(building.hiddenFloorIds && building.hiddenFloorIds.has(floorEntry.floor.id));
    });
  }

  return {
    extensions: {
      adapters, onToolChange, handleToolClick, handleToolHover, handleKey, handleEscape, treeRoots, addMenuSections, pickMeshes,
      roomModes, applyRoomTransform, renderRoomExtra,
      revealInTree(kind, id, expanded) { if (kind === 'annex') { expanded.add('annexes'); } }
    },
    attach(editorCore) { core = editorCore; installToolButtons(); },
    freezeFloor, unfreezeFloor, addUndergroundFloor, addAboveFloor, addAnnex, splitRoom, ensurePlanFloor,
    onUndergroundCreated(listener) { hooks.undergroundCreated.push(listener); },
    isDrawing: () => Boolean(drawing)
  };
}
