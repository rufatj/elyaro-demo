/* Redaktor nüvəsi: Baxış / Redaktə rejimi, seçim, TransformControls (köçür / fırlat / ölçü), snapping, ölçü xətləri,
   undo/redo (Ctrl+Z / Ctrl+Y), kopyala/yapışdır, sil, obyekt ağacı (sol) və xüsusiyyətlər paneli (sağ), ölçmə aləti. */
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { createHistory } from './history.js';
import { snapPoint, axisDistancesToWalls, rectangleSegments, formatMeters, snapToGrid } from './snapping.js';
import { DimensionLayer } from './dimensions.js';
import { SITE_OBJECT_TYPES, siteTypeInfo } from '../site-types.js';
import { saveModel, createId, isValidModel, normalizeModel, assignFloorLevels } from '../model.js';
import { escapeHtml, formatNumber } from '../story.js';

const $ = (selector) => document.querySelector(selector);
const DEGREE = Math.PI / 180;

export function createEditorCore(api, extensions = {}) {
  const { state, stage, building } = api;
  state.mode = 'view';
  state.selection = null;
  state.tool = 'translate';
  state.gridStep = 0.5;
  state.snapEnabled = true;
  const history = createHistory(80);
  const listeners = { modelChanged: [], selectionChanged: [], modeChanged: [] };
  const expandedNodes = new Set(['building', 'site']);
  let clipboard = null;
  let measureStart = null;
  let lastPointerEvent = null;

  /* ---------- 3D köməkçilər ---------- */
  const ghost = new THREE.Group();
  ghost.name = 'editor-ghost';
  const ghostBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: '#0a5bd3', depthTest: false, transparent: true }));
  ghostBox.renderOrder = 15;
  const ghostFill = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#2f86ff', transparent: true, opacity: 0.16, depthWrite: false }));
  ghost.add(ghostBox, ghostFill);
  ghost.visible = false;
  stage.scene.add(ghost);
  const hoverBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: '#ff9f1a', depthTest: false, transparent: true, opacity: 0.95 }));
  hoverBox.renderOrder = 14;
  hoverBox.visible = false;
  stage.scene.add(hoverBox);
  const transform = new TransformControls(stage.camera, stage.renderer.domElement);
  transform.setSize(1.1);
  transform.visible = false;
  stage.scene.add(transform);
  const dimensions = new DimensionLayer(stage.scene, 'dimension-tag');
  const savedDimensions = new DimensionLayer(stage.scene, 'dimension-tag saved');
  const rubberBand = new DimensionLayer(stage.scene, 'dimension-tag emphasis');
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let transformStart = null;

  transform.addEventListener('dragging-changed', (event) => {
    stage.controls.enabled = !event.value;
    if (event.value) { transformStart = { position: ghost.position.clone(), rotation: ghost.rotation.y, scale: ghost.scale.x }; return; }
    finishTransform();
  });
  transform.addEventListener('objectChange', () => {
    if (!state.selection) { return; }
    if (transform.mode === 'translate') {
      const adapter = adapters[state.selection.kind];
      const snapped = snapPoint({ x: ghost.position.x, z: ghost.position.z }, {
        grid: state.snapEnabled ? state.gridStep : 0, segments: state.snapEnabled ? snapSegments() : [], threshold: 0.6,
        disabled: Boolean(lastPointerEvent && lastPointerEvent.altKey)
      });
      ghost.position.x = snapped.x;
      ghost.position.z = snapped.z;
      if (adapter.lockY !== false) { ghost.position.y = transformStart ? transformStart.position.y : ghost.position.y; }
      setStatus(snapped.kind === 'grid' ? `Tor: ${formatMeters(state.gridStep)}` : snapped.kind === 'wall' ? 'Divara yapışdı' : snapped.kind === 'endpoint' ? 'Divarın ucu' : snapped.kind === 'midpoint' ? 'Divarın ortası' : snapped.kind === 'intersection' ? 'Kəsişmə' : 'Snap söndürülüb (Alt)');
    }
    if (transform.mode === 'rotate' && state.snapEnabled) { ghost.rotation.y = Math.round(ghost.rotation.y / (15 * DEGREE)) * 15 * DEGREE; }
    if (transform.mode === 'scale') {
      const adapter = adapters[state.selection.kind];
      if (adapter.uniformScale === false) {
        ghost.scale.set(Math.max(0.05, ghost.scale.x), 1, Math.max(0.05, ghost.scale.z));
      } else {
        const uniform = Math.max(0.2, ghost.scale.x * ghost.scale.z > 0 ? (ghost.scale.x + ghost.scale.z) / 2 : 1);
        ghost.scale.set(uniform, uniform, uniform);
      }
    }
    showSelectionDimensions();
  });
  stage.renderer.domElement.addEventListener('pointermove', (event) => { lastPointerEvent = event; }, true);

  /* ---------- Varlıq adapterləri: seçilən hər növ üçün tapmaq, sərhəd, tətbiq, silmək, kopyalamaq ---------- */
  function findRoom(roomId) {
    for (const floor of state.model.floors) { const room = floor.rooms.find((item) => item.id === roomId); if (room) { return { floor, room }; } }
    return null;
  }
  const adapters = {
    building: {
      label: () => state.model.building.name || 'Bina',
      exists: () => true,
      bounds() {
        const size = building.dimensions();
        const height = building.totalHeight();
        const bottom = building.floorBaseY(0);
        return { center: new THREE.Vector3(0, (bottom + height) / 2, 0), size: new THREE.Vector3(size.width, height - bottom, size.depth), rotation: 0 };
      },
      modes: []
    },
    floor: {
      label: (id) => (state.model.floors.find((floor) => floor.id === id) || {}).name || 'Mərtəbə',
      exists: (id) => state.model.floors.some((floor) => floor.id === id),
      bounds(id) {
        const index = state.model.floors.findIndex((floor) => floor.id === id);
        const entry = building.floors[index];
        const size = building.dimensions();
        const y = entry ? entry.currentY : building.floorBaseY(index);
        return { center: new THREE.Vector3(0, y + size.floorHeight / 2, 0), size: new THREE.Vector3(size.width, size.floorHeight, size.depth), rotation: 0 };
      },
      modes: [],
      remove(id) { state.model.floors = state.model.floors.filter((floor) => floor.id !== id); },
      copy(id) { return JSON.parse(JSON.stringify(state.model.floors.find((floor) => floor.id === id))); },
      paste(data) {
        const copy = renewIds(data);
        copy.name = data.name + ' (kopya)';
        const roofIndex = state.model.floors.findIndex((floor) => floor.kind === 'roof');
        if (roofIndex >= 0 && !copy.underground) { state.model.floors.splice(roofIndex, 0, copy); } else { state.model.floors.push(copy); }
        return copy.id;
      }
    },
    room: {
      label: (id) => (findRoom(id) || { room: { name: 'Otaq' } }).room.name,
      exists: (id) => Boolean(findRoom(id)),
      bounds(id) {
        const entry = building.roomEntries.get(id);
        if (!entry) { return null; }
        const floorEntry = building.floors[entry.floorIndex];
        const y = (floorEntry ? floorEntry.currentY : 0) + entry.floorY + entry.wallHeight / 2;
        return { center: new THREE.Vector3(entry.center.x, y, entry.center.z), size: new THREE.Vector3(entry.rectangle.width, entry.wallHeight, entry.rectangle.depth), rotation: 0 };
      },
      modes: (id) => (extensions.roomModes ? extensions.roomModes(id) : []),
      uniformScale: false,
      apply: (id, result) => { if (extensions.applyRoomTransform) { extensions.applyRoomTransform(id, result); } },
      renderExtra: extensions.renderRoomExtra,
      remove(id) { const found = findRoom(id); if (found) { found.floor.rooms = found.floor.rooms.filter((room) => room.id !== id); } },
      copy(id) { const found = findRoom(id); return found ? { floorId: found.floor.id, room: JSON.parse(JSON.stringify(found.room)) } : null; },
      paste(data) {
        const floor = state.model.floors.find((item) => item.id === data.floorId) || state.model.floors[Math.min(1, state.model.floors.length - 1)];
        const copy = renewIds(data.room);
        copy.name = data.room.name + ' (kopya)';
        copy.findingIds = [];
        floor.rooms.push(copy);
        return copy.id;
      }
    },
    site: {
      label: (id) => { const object = findSite(id); return object ? (object.name || siteTypeInfo(object.type).name) : 'Obyekt'; },
      exists: (id) => Boolean(findSite(id)),
      bounds(id) {
        const entry = building.siteEntries && building.siteEntries.get(id);
        if (!entry) { return null; }
        const object = entry.object;
        return { center: new THREE.Vector3(Number(object.x) || 0, entry.size[1] / 2, Number(object.z) || 0), size: new THREE.Vector3(entry.size[0], entry.size[1], entry.size[2]), rotation: Number(object.rotation) || 0 };
      },
      modes: () => ['translate', 'rotate', 'scale'],
      apply(id, result) {
        const object = findSite(id);
        object.x = round3(result.position.x);
        object.z = round3(result.position.z);
        object.rotation = round3(result.rotation);
        object.scale = round3(Math.max(0.1, (Number(object.scale) || 1) * result.scaleFactor));
      },
      remove(id) { state.model.site.objects = state.model.site.objects.filter((object) => object.id !== id); },
      copy(id) { return JSON.parse(JSON.stringify(findSite(id))); },
      paste(data) {
        const copy = { ...JSON.parse(JSON.stringify(data)), id: createId('site'), x: round3((Number(data.x) || 0) + 2), z: round3((Number(data.z) || 0) + 2) };
        state.model.site.objects.push(copy);
        return copy.id;
      }
    },
    dimension: {
      label: (id) => { const item = state.model.dimensions.find((dimension) => dimension.id === id); return item ? 'Ölçü ' + formatMeters(distance3(item.a, item.b)) : 'Ölçü'; },
      exists: (id) => state.model.dimensions.some((dimension) => dimension.id === id),
      bounds(id) {
        const item = state.model.dimensions.find((dimension) => dimension.id === id);
        if (!item) { return null; }
        const center = new THREE.Vector3((item.a.x + item.b.x) / 2, (item.a.y + item.b.y) / 2, (item.a.z + item.b.z) / 2);
        return { center, size: new THREE.Vector3(Math.max(Math.abs(item.a.x - item.b.x), 0.3), 0.3, Math.max(Math.abs(item.a.z - item.b.z), 0.3)), rotation: 0 };
      },
      modes: () => [],
      remove(id) { state.model.dimensions = state.model.dimensions.filter((dimension) => dimension.id !== id); }
    }
  };
  Object.assign(adapters, extensions.adapters || {});
  function findSite(id) { return (state.model.site.objects || []).find((object) => object.id === id); }
  function renewIds(data) {
    const copy = JSON.parse(JSON.stringify(data));
    const prefixes = { floor: 'floor', room: 'room', device: 'device' };
    (function walk(node) {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (!node || typeof node !== 'object') { return; }
      if (typeof node.id === 'string') { const prefix = node.id.split('-')[0]; node.id = createId(prefixes[prefix] || prefix || 'item'); }
      Object.values(node).forEach(walk);
    })(copy);
    return copy;
  }

  /* ---------- Snapping üçün divar seqmentləri: bina konturu, korpuslar, açıq mərtəbənin plan divarları ---------- */
  function snapSegments() {
    const size = building.dimensions();
    const segments = rectangleSegments(0, 0, size.width, size.depth, 0, 'building');
    for (const annex of state.model.annexes || []) {
      segments.push(...rectangleSegments(Number(annex.offset && annex.offset.x) || 0, Number(annex.offset && annex.offset.z) || 0, Number(annex.footprintWidth) || 20, Number(annex.footprintDepth) || 12, Number(annex.rotation) || 0, 'annex-' + annex.id));
    }
    const floor = activeFloor();
    if (floor && floor.plan && Array.isArray(floor.plan.walls)) { segments.push(...floor.plan.walls.map((wall) => ({ ...wall }))); }
    for (const extra of (extensions.extraSegments ? extensions.extraSegments() : [])) { segments.push(extra); }
    return segments;
  }
  function activeFloor() {
    if (state.selection && state.selection.kind === 'room') { const found = findRoom(state.selection.id); if (found) { return found.floor; } }
    if (state.selection && state.selection.kind === 'floor') { return state.model.floors.find((floor) => floor.id === state.selection.id) || null; }
    if (state.viewMode === 'floor' && state.selectedFloorIndex >= 0) { return state.model.floors[state.selectedFloorIndex]; }
    return null;
  }

  /* ---------- Model dəyişikliyi: saxla, yenidən qur, tarixçəyə yaz, panelləri yenilə ---------- */
  function commitModel(label, options = {}) {
    assignFloorLevels(state.model.floors);
    saveModel(state.model);
    if (options.rebuild !== false) {
      building.build(state.model);
      building.setLayout(state.viewMode, state.explode, state.viewMode === 'floor' ? state.selectedFloorIndex : -1);
      if (state.selectedRoomId && building.roomEntries.has(state.selectedRoomId)) { building.setSelected(state.selectedRoomId); }
      document.getElementById('building-title').textContent = state.model.building.name;
    }
    history.record(state.model, label);
    if (state.selection && !adapters[state.selection.kind].exists(state.selection.id)) { state.selection = null; }
    api.refresh();
    renderSavedDimensions();
    placeGhost();
    renderTree();
    renderProps();
    for (const listener of listeners.modelChanged) { listener(label); }
    if (window.parent && window.parent !== window) { window.parent.postMessage({ type: 'theta-model-changed' }, '*'); }
  }
  /* Forma sahələri (editor.js) modeli birbaşa dəyişib öz commit-ini edir — burada yalnız tarixçəyə yazırıq */
  function recordExternalChange(label) {
    history.record(state.model, label);
    if (state.selection && !adapters[state.selection.kind].exists(state.selection.id)) { state.selection = null; }
    renderSavedDimensions();
    placeGhost();
    if (state.mode === 'edit') { renderTree(); renderProps(); }
    for (const listener of listeners.modelChanged) { listener(label); }
  }
  function restoreFromHistory(result, verb) {
    if (!result) { setStatus(verb === 'undo' ? 'Geri qaytarılacaq addım yoxdur' : 'Təkrarlanacaq addım yoxdur'); return; }
    const selection = state.selection;
    api.setModel(normalizeModel(result.model), { keepCamera: true, fromHistory: true });
    state.selection = selection && adapters[selection.kind] && adapters[selection.kind].exists(selection.id) ? selection : null;
    renderSavedDimensions();
    placeGhost();
    renderTree();
    renderProps();
    for (const listener of listeners.modelChanged) { listener(verb); }
    setStatus((verb === 'undo' ? 'Geri qaytarıldı: ' : 'Təkrarlandı: ') + result.label);
  }
  function undo() { restoreFromHistory(history.undo(), 'undo'); }
  function redo() { restoreFromHistory(history.redo(), 'redo'); }

  /* ---------- Seçim ---------- */
  function select(kind, id, options = {}) {
    state.selection = kind ? { kind, id } : null;
    if (kind === 'room') { state.selectedRoomId = id; building.setSelected(id); } else { state.selectedRoomId = null; building.setSelected(null); }
    if (kind === 'room' && options.focus) {
      const entry = building.roomEntries.get(id);
      if (entry && entry.floorIndex < state.model.floors.length - 1 && state.viewMode !== 'floor') { state.selectedFloorIndex = entry.floorIndex; api.setViewMode('floor', { keepCamera: true }); }
      setTimeout(() => api.focusRooms([id], { extraDistance: 2 }), 40);
    }
    if (kind === 'floor' && options.focus) {
      const index = state.model.floors.findIndex((floor) => floor.id === id);
      if (index >= 0) { state.selectedFloorIndex = index; api.setViewMode('floor'); }
    }
    if (kind === 'site' && options.focus) { flyToSelection(); }
    placeGhost();
    renderTree();
    renderProps();
    for (const listener of listeners.selectionChanged) { listener(state.selection); }
  }
  function flyToSelection() {
    const bounds = selectionBounds();
    if (!bounds) { return; }
    const radius = Math.max(bounds.size.length(), 6);
    const direction = new THREE.Vector3(stage.camera.position.x - stage.controls.target.x, 0, stage.camera.position.z - stage.controls.target.z).normalize();
    if (direction.lengthSq() < 0.1) { direction.set(0.7, 0, 0.7); }
    const distance = radius * 2.4 + 10;
    stage.flyTo(new THREE.Vector3(bounds.center.x + direction.x * distance, bounds.center.y + distance * 0.7, bounds.center.z + direction.z * distance), bounds.center.clone(), 1100);
  }
  function selectionBounds() {
    if (!state.selection) { return null; }
    const adapter = adapters[state.selection.kind];
    return adapter && adapter.bounds ? adapter.bounds(state.selection.id) : null;
  }
  function allowedModes() {
    if (!state.selection) { return []; }
    const adapter = adapters[state.selection.kind];
    const modes = typeof adapter.modes === 'function' ? adapter.modes(state.selection.id) : adapter.modes || [];
    return modes;
  }
  function placeGhost() {
    const bounds = state.mode === 'edit' ? selectionBounds() : null;
    if (!bounds) {
      ghost.visible = false;
      transform.detach();
      transform.visible = false;
      dimensions.clear();
      return;
    }
    ghost.visible = true;
    ghost.position.copy(bounds.center);
    ghost.rotation.set(0, bounds.rotation || 0, 0);
    ghost.scale.set(1, 1, 1);
    ghostBox.scale.copy(bounds.size).addScalar(0.08);
    ghostFill.scale.copy(bounds.size).addScalar(0.04);
    const modes = allowedModes();
    const mode = modes.includes(state.tool) ? state.tool : modes[0];
    if (mode && state.tool !== 'measure') {
      transform.attach(ghost);
      transform.visible = true;
      transform.setMode(mode);
      transform.showY = mode === 'rotate';
      transform.showX = mode !== 'rotate';
      transform.showZ = mode !== 'rotate';
    } else {
      transform.detach();
      transform.visible = false;
    }
    showSelectionDimensions();
    updateToolButtons();
  }
  function finishTransform() {
    if (!state.selection || !transformStart) { return; }
    const adapter = adapters[state.selection.kind];
    const moved = ghost.position.distanceTo(transformStart.position) > 0.001 || Math.abs(ghost.rotation.y - transformStart.rotation) > 0.0001 || Math.abs(ghost.scale.x - 1) > 0.0001 || Math.abs(ghost.scale.z - 1) > 0.0001;
    transformStart = null;
    if (!moved || !adapter.apply) { placeGhost(); return; }
    adapter.apply(state.selection.id, { position: ghost.position.clone(), rotation: ghost.rotation.y, scaleFactor: ghost.scale.x, scale: ghost.scale.clone() });
    const verb = transform.mode === 'translate' ? 'köçürüldü' : transform.mode === 'rotate' ? 'fırladıldı' : 'ölçüsü dəyişdi';
    commitModel(adapter.label(state.selection.id) + ' ' + verb);
  }

  /* Seçilmiş obyektin ölçüləri və ən yaxın divarlara qədər məsafə */
  function showSelectionDimensions() {
    if (!ghost.visible || !state.selection) { dimensions.clear(); return; }
    const bounds = selectionBounds();
    if (!bounds) { dimensions.clear(); return; }
    const items = [];
    const y = ghost.position.y - (bounds.size.y / 2) + 0.15;
    const sizeX = bounds.size.x * ghost.scale.x;
    const sizeZ = bounds.size.z * ghost.scale.z;
    const cos = Math.cos(ghost.rotation.y); const sin = Math.sin(ghost.rotation.y);
    const toWorld = (u, v) => ({ x: ghost.position.x + u * cos + v * sin, y, z: ghost.position.z - u * sin + v * cos });
    if (['site', 'room', 'floor', 'building', 'device', 'annex', 'wall'].includes(state.selection.kind)) {
      items.push({ from: toWorld(-sizeX / 2, sizeZ / 2 + 0.6), to: toWorld(sizeX / 2, sizeZ / 2 + 0.6), emphasis: true });
      items.push({ from: toWorld(sizeX / 2 + 0.6, -sizeZ / 2), to: toWorld(sizeX / 2 + 0.6, sizeZ / 2), emphasis: true });
    }
    if (state.selection.kind === 'site' || state.selection.kind === 'device') {
      for (const measure of axisDistancesToWalls({ x: ghost.position.x, z: ghost.position.z }, snapSegments(), 60)) {
        items.push({ from: { x: measure.from.x, y, z: measure.from.z }, to: { x: measure.to.x, y, z: measure.to.z } });
      }
    }
    dimensions.show(items);
  }

  /* ---------- Saxlanılan ölçmələr (Ölçmə aləti) ---------- */
  function renderSavedDimensions() {
    if (state.mode !== 'edit') { savedDimensions.clear(); return; }
    savedDimensions.show((state.model.dimensions || []).map((item) => ({ from: item.a, to: item.b, id: item.id })));
    for (const label of savedDimensions.labels) {
      label.element.addEventListener('pointerdown', (event) => { event.stopPropagation(); select('dimension', label.element.dataset.dimensionId); });
    }
  }
  function pointOnGround(event) {
    const bounds = stage.renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
    pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
    raycaster.setFromCamera(pointer, stage.camera);
    const floor = activeFloorForPlacement();
    groundPlane.constant = -floor.y;
    const hit = new THREE.Vector3();
    return raycaster.ray.intersectPlane(groundPlane, hit) ? { x: hit.x, y: floor.y, z: hit.z, floorId: floor.id } : null;
  }
  /* Yerləşdirmə müstəvisi: mərtəbə görünüşündə seçilmiş mərtəbənin döşəməsi, əks halda torpaq (y = 0) */
  function activeFloorForPlacement() {
    if (state.viewMode === 'floor' && state.selectedFloorIndex >= 0) {
      const entry = building.floors[state.selectedFloorIndex];
      return { y: (entry ? entry.currentY : building.floorBaseY(state.selectedFloorIndex)) + 0.36, id: state.model.floors[state.selectedFloorIndex].id, index: state.selectedFloorIndex };
    }
    return { y: 0.12, id: null, index: -1 };
  }
  function snappedGroundPoint(event, origin) {
    const point = pointOnGround(event);
    if (!point) { return null; }
    const snapped = snapPoint(point, { grid: state.snapEnabled ? state.gridStep : 0, segments: state.snapEnabled ? snapSegments() : [], axisOrigin: event.shiftKey ? origin : null, disabled: event.altKey });
    return { x: snapped.x, y: point.y, z: snapped.z, floorId: point.floorId, kind: snapped.kind };
  }

  /* ---------- Klik və hover (redaktə rejimində) ---------- */
  function pickEntity(event) {
    const bounds = stage.renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
    pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
    raycaster.setFromCamera(pointer, stage.camera);
    const candidates = [...(extensions.pickMeshes ? extensions.pickMeshes() : []), ...building.visiblePickMeshes(), ...(building.sitePickMeshes || [])];
    const hits = raycaster.intersectObjects(candidates, false);
    const solid = hits.filter((hit) => !hit.object.userData.surface);
    let preferred = solid[0] || hits[0];
    if (!preferred) { return null; }
    /* Yaxın (0,6 m daxilində) olan və prioriteti yüksək obyekt (açırım > divar > otaq) üstünlük alır */
    for (const hit of solid) {
      if (hit.distance - preferred.distance > 0.6) { break; }
      if ((hit.object.userData.priority || 0) > (preferred.object.userData.priority || 0)) { preferred = hit; }
    }
    const data = preferred.object.userData;
    if (data.entityKind) { return { kind: data.entityKind, id: data.entityId }; }
    if (data.siteObjectId) { return { kind: 'site', id: data.siteObjectId }; }
    if (data.roomId) { return { kind: 'room', id: data.roomId }; }
    return null;
  }
  function handleClick(event) {
    if (transform.dragging || transform.axis) { return; }
    if (state.tool === 'measure') { handleMeasureClick(event); return; }
    if (extensions.handleToolClick && extensions.handleToolClick(event, { snappedGroundPoint, pointOnGround, commitModel, select, setStatus })) { return; }
    const picked = pickEntity(event);
    if (!picked) { select(null); return; }
    select(picked.kind, picked.id);
  }
  function handleHover(event) {
    if (state.tool === 'measure') {
      hoverBox.visible = false;
      if (measureStart) {
        const point = snappedGroundPoint(event, measureStart);
        if (point) { rubberBand.show([{ from: measureStart, to: point }]); }
      }
      return;
    }
    if (extensions.handleToolHover && extensions.handleToolHover(event, { snappedGroundPoint, pointOnGround })) { hoverBox.visible = false; return; }
    if (transform.dragging) { hoverBox.visible = false; return; }
    const picked = pickEntity(event);
    const same = picked && state.selection && picked.kind === state.selection.kind && picked.id === state.selection.id;
    const bounds = picked && !same && adapters[picked.kind] && adapters[picked.kind].bounds ? adapters[picked.kind].bounds(picked.id) : null;
    hoverBox.visible = Boolean(bounds);
    if (bounds) {
      hoverBox.position.copy(bounds.center);
      hoverBox.rotation.set(0, bounds.rotation || 0, 0);
      hoverBox.scale.copy(bounds.size).addScalar(0.12);
    }
    stage.renderer.domElement.style.cursor = picked ? 'pointer' : 'default';
  }
  function handleMeasureClick(event) {
    const point = snappedGroundPoint(event, measureStart);
    if (!point) { return; }
    if (!measureStart) { measureStart = point; setStatus('Ölçmə: ikinci nöqtəni seçin (Shift — ox kilidi, Alt — snapsız, Esc — ləğv)'); return; }
    const item = { id: createId('dimension'), a: { x: round3(measureStart.x), y: round3(measureStart.y), z: round3(measureStart.z) }, b: { x: round3(point.x), y: round3(point.y), z: round3(point.z) } };
    measureStart = null;
    rubberBand.clear();
    if (distance3(item.a, item.b) < 0.05) { return; }
    state.model.dimensions.push(item);
    commitModel('Ölçü əlavə olundu: ' + formatMeters(distance3(item.a, item.b)), { rebuild: false });
    setStatus('Ölçü: ' + formatMeters(distance3(item.a, item.b)) + ' — yeni ölçü üçün yenidən klikləyin');
  }

  /* ---------- Silmək, kopyalamaq, yapışdırmaq ---------- */
  function deleteSelection() {
    if (!state.selection) { return; }
    const adapter = adapters[state.selection.kind];
    if (!adapter.remove) { setStatus('Bu obyekt silinmir'); return; }
    const label = adapter.label(state.selection.id);
    adapter.remove(state.selection.id);
    state.selection = null;
    state.selectedRoomId = null;
    commitModel(label + ' silindi');
    setStatus(label + ' silindi — Ctrl+Z ilə qaytarın');
  }
  function copySelection() {
    if (!state.selection || !adapters[state.selection.kind].copy) { setStatus('Kopyalanacaq obyekt seçilməyib'); return false; }
    clipboard = { kind: state.selection.kind, data: adapters[state.selection.kind].copy(state.selection.id) };
    setStatus('Kopyalandı: ' + adapters[state.selection.kind].label(state.selection.id) + ' — Ctrl+V ilə yapışdırın');
    return true;
  }
  function paste() {
    if (!clipboard) { setStatus('Bufer boşdur — əvvəlcə Ctrl+C'); return; }
    const adapter = adapters[clipboard.kind];
    const newId = adapter.paste(JSON.parse(JSON.stringify(clipboard.data)));
    if (clipboard.kind === 'site') { clipboard.data = JSON.parse(JSON.stringify(findSite(newId))); }
    state.selection = { kind: clipboard.kind, id: newId };
    commitModel(adapter.label(newId) + ' yapışdırıldı');
  }
  function duplicate() { if (copySelection()) { paste(); } }

  /* ---------- Ərazi obyekti əlavə etmək (kameranın baxdığı nöqtəyə) ---------- */
  function addSiteObject(type, position) {
    const target = position || stage.controls.target;
    const info = siteTypeInfo(type);
    const object = { id: createId('site'), type, x: round3(snapToGrid(target.x, state.gridStep)), z: round3(snapToGrid(target.z, state.gridStep)), rotation: 0, scale: 1 };
    if (info.resizable) { object.props = { width: type === 'fence' ? 10 : 12, depth: type === 'fence' ? 0.12 : 6 }; }
    if (info.powered) { object.powerSource = 'building'; }
    if (type === 'streetLamp') { object.catalogId = 'street-lamp-led'; }
    if (type === 'car') { object.props = { color: '#2c4f7c' }; }
    state.model.site.objects.push(object);
    state.selection = { kind: 'site', id: object.id };
    state.tool = 'translate';
    commitModel(info.name + ' əlavə olundu');
    return object;
  }

  /* ---------- Rejim ---------- */
  function setMode(mode) {
    if (state.mode === mode) { return; }
    state.mode = mode;
    const editing = mode === 'edit';
    document.getElementById('twin').classList.toggle('editing', editing);
    document.querySelectorAll('#mode-switch button').forEach((button) => button.classList.toggle('on', button.dataset.mode === mode));
    $('#editor-panel').hidden = !editing;
    $('#edit-toolbar').hidden = !editing;
    $('#props-panel').hidden = !editing;
    $('#edit-status').hidden = !editing;
    $('#anomaly-panel').hidden = editing;
    if (editing) {
      if (api.live && api.live.isOpen()) { api.live.close(); }
      $('#detail-panel').hidden = true;
      if (state.selectedRoomId) { state.selection = { kind: 'room', id: state.selectedRoomId }; }
      setStatus('Redaktə: obyekti seçin · W köçür · E fırlat · S ölçü · D ölçmə · Ctrl+Z geri · Del sil');
    } else {
      state.selection = null;
      measureStart = null;
      rubberBand.clear();
      hoverBox.visible = false;
      api.renderDetailPanel();
    }
    placeGhost();
    renderSavedDimensions();
    renderTree();
    renderProps();
    for (const listener of listeners.modeChanged) { listener(mode); }
  }
  function setTool(tool) {
    state.tool = tool;
    measureStart = null;
    rubberBand.clear();
    if (tool === 'measure') { setStatus('Ölçmə: birinci nöqtəni seçin (snap: tor və divarlar)'); }
    else if (['translate', 'rotate', 'scale', 'select'].includes(tool)) { setStatus('Redaktə: obyekti seçin · W köçür · E fırlat · S ölçü · D ölçmə · A divar · O otaq · Ctrl+Z geri · Del sil'); }
    if (extensions.onToolChange) { extensions.onToolChange(tool, { setStatus }); }
    placeGhost();
    updateToolButtons();
  }
  function updateToolButtons() {
    const modes = allowedModes();
    document.querySelectorAll('#edit-toolbar [data-tool]').forEach((button) => {
      const tool = button.dataset.tool;
      button.classList.toggle('on', state.tool === tool);
      if (['translate', 'rotate', 'scale'].includes(tool)) { button.disabled = Boolean(state.selection) && !modes.includes(tool); }
    });
    const undoButton = $('#undo-button');
    const redoButton = $('#redo-button');
    if (undoButton) { undoButton.disabled = !history.canUndo(); undoButton.title = history.canUndo() ? 'Geri: ' + history.undoLabel() + ' (Ctrl+Z)' : 'Geri (Ctrl+Z)'; }
    if (redoButton) { redoButton.disabled = !history.canRedo(); redoButton.title = history.canRedo() ? 'Təkrar: ' + history.redoLabel() + ' (Ctrl+Y)' : 'Təkrar (Ctrl+Y)'; }
    const snapButton = $('#snap-button');
    if (snapButton) { snapButton.classList.toggle('on', state.snapEnabled); }
  }
  history.onChange(updateToolButtons);
  let statusTimer = null;
  function setStatus(text) {
    const element = $('#edit-status');
    if (!element) { return; }
    element.textContent = text;
    clearTimeout(statusTimer);
  }

  /* ---------- Obyekt ağacı (sol panel) ---------- */
  function renderTree() {
    const body = $('#tree-body');
    if (!body || state.mode !== 'edit') { return; }
    const filter = ($('#tree-search') ? $('#tree-search').value : '').trim().toLocaleLowerCase('az');
    const scrollTop = body.scrollTop;
    body.innerHTML = '';
    const matches = (text) => !filter || String(text).toLocaleLowerCase('az').includes(filter);
    function node(container, options) {
      const { key, label, meta, kind, id, children, depth, icon, eye } = options;
      const hasChildren = Boolean(children && children.length);
      const open = filter ? true : expandedNodes.has(key);
      const row = document.createElement('div');
      row.className = 'tree-row' + (state.selection && state.selection.kind === kind && state.selection.id === id ? ' selected' : '');
      row.style.paddingLeft = (6 + depth * 14) + 'px';
      row.dataset.kind = kind || '';
      row.dataset.id = id || '';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'tree-toggle';
      toggle.textContent = hasChildren ? (open ? '▾' : '▸') : '';
      toggle.tabIndex = hasChildren ? 0 : -1;
      toggle.setAttribute('aria-label', open ? 'Bağla' : 'Aç');
      toggle.addEventListener('click', (event) => { event.stopPropagation(); if (expandedNodes.has(key)) { expandedNodes.delete(key); } else { expandedNodes.add(key); } renderTree(); });
      row.appendChild(toggle);
      const text = document.createElement('span');
      text.className = 'tree-label';
      text.textContent = (icon ? icon + ' ' : '') + label;
      row.appendChild(text);
      if (meta) { const metaElement = document.createElement('span'); metaElement.className = 'tree-meta'; metaElement.textContent = meta; row.appendChild(metaElement); }
      if (eye) {
        const eyeButton = document.createElement('button');
        eyeButton.type = 'button';
        eyeButton.className = 'tree-eye' + (eye.hidden ? ' off' : '');
        eyeButton.title = eye.hidden ? 'Göstər' : 'Gizlət';
        eyeButton.textContent = eye.hidden ? '◌' : '◉';
        eyeButton.addEventListener('click', (event) => { event.stopPropagation(); eye.toggle(); renderTree(); });
        row.appendChild(eyeButton);
      }
      if (kind) { row.addEventListener('click', () => select(kind, id, { focus: true })); }
      else if (hasChildren) { row.addEventListener('click', () => toggle.click()); }
      container.appendChild(row);
      if (hasChildren && open) { for (const child of children) { node(container, { ...child, depth: depth + 1 }); } }
    }
    const model = state.model;
    /* Ərazi: qruplar → obyektlər */
    const groups = {};
    (model.site.objects || []).forEach((object) => {
      const info = siteTypeInfo(object.type);
      if (!matches(info.name) && !matches(info.group)) { return; }
      (groups[info.group] = groups[info.group] || []).push(object);
    });
    const siteChildren = Object.entries(groups).map(([groupName, objects]) => ({
      key: 'site-group-' + groupName, label: groupName, meta: String(objects.length),
      children: objects.map((object, index) => ({ key: 'site-' + object.id, label: (object.name || siteTypeInfo(object.type).name) + ' ' + (index + 1), kind: 'site', id: object.id, meta: object.powerSource === 'city' ? 'şəhər xətti' : object.catalogId ? 'bina şəbəkəsi' : '' }))
    }));
    /* Bina → mərtəbələr → otaqlar → cihazlar */
    const floorChildren = [];
    for (let floorIndex = model.floors.length - 1; floorIndex >= 0; floorIndex -= 1) {
      const floor = model.floors[floorIndex];
      const roomChildren = floor.rooms.filter((room) => matches(room.name) || matches(floor.name) || room.devices.some((device) => matches(device.name))).map((room) => ({
        key: 'room-' + room.id, label: room.name, kind: 'room', id: room.id, meta: formatNumber(room.area) + ' m²',
        children: room.devices.filter((device) => matches(device.name) || matches(room.name) || matches(floor.name)).map((device) => ({
          key: 'device-' + device.id, label: device.name, kind: adapters.device ? 'device' : 'room', id: adapters.device ? device.id : room.id,
          meta: (Number(device.quantity) > 1 ? device.quantity + ' × ' : '') + formatNumber(device.powerKw, 1) + ' kVt'
        }))
      }));
      if (filter && !roomChildren.length && !matches(floor.name)) { continue; }
      const hidden = building.hiddenFloorIds && building.hiddenFloorIds.has(floor.id);
      floorChildren.push({
        key: 'floor-' + floor.id, label: floor.name, kind: 'floor', id: floor.id, meta: (floor.level < 0 ? 'yeraltı · ' : '') + floor.rooms.length + ' otaq', children: roomChildren,
        eye: { hidden, toggle: () => toggleFloorVisibility(floor.id) }
      });
    }
    const roots = [
      { key: 'site', label: 'Ərazi', icon: '🌳', meta: String((model.site.objects || []).length), children: siteChildren },
      { key: 'building', label: model.building.name || 'Bina', icon: '🏢', kind: 'building', id: 'building', meta: model.floors.length + ' mərtəbə', children: floorChildren }
    ];
    for (const extra of (extensions.treeRoots ? extensions.treeRoots({ matches, formatNumber }) : [])) { roots.push(extra); }
    if ((model.dimensions || []).length) {
      roots.push({ key: 'dimensions', label: 'Ölçülər', icon: '📏', meta: String(model.dimensions.length), children: model.dimensions.map((item) => ({ key: 'dimension-' + item.id, label: formatMeters(distance3(item.a, item.b)), kind: 'dimension', id: item.id })) });
    }
    for (const root of roots) { node(body, { ...root, depth: 0 }); }
    body.scrollTop = scrollTop;
    const selectedRow = body.querySelector('.tree-row.selected');
    if (selectedRow && selectedRow.dataset.scrollIntoView !== 'done') { selectedRow.scrollIntoView({ block: 'nearest' }); }
  }
  function revealInTree(kind, id) {
    if (kind === 'room') { const found = findRoom(id); if (found) { expandedNodes.add('building'); expandedNodes.add('floor-' + found.floor.id); } }
    if (kind === 'floor') { expandedNodes.add('building'); }
    if (kind === 'site') { const object = findSite(id); if (object) { expandedNodes.add('site'); expandedNodes.add('site-group-' + siteTypeInfo(object.type).group); } }
    if (extensions.revealInTree) { extensions.revealInTree(kind, id, expandedNodes); }
  }
  listeners.selectionChanged.push((selection) => { if (selection) { revealInTree(selection.kind, selection.id); renderTree(); } });
  function toggleFloorVisibility(floorId) {
    building.hiddenFloorIds = building.hiddenFloorIds || new Set();
    if (building.hiddenFloorIds.has(floorId)) { building.hiddenFloorIds.delete(floorId); } else { building.hiddenFloorIds.add(floorId); }
    stage.markActivity();
  }

  /* ---------- Xüsusiyyətlər paneli (sağ) ---------- */
  function renderProps() {
    const body = $('#props-body');
    if (!body || state.mode !== 'edit') { return; }
    body.innerHTML = '';
    const title = $('#props-title');
    /* Undo/yeni model seçilmiş varlığı silmiş ola bilər */
    if (state.selection && !(adapters[state.selection.kind] && adapters[state.selection.kind].exists(state.selection.id))) { state.selection = null; placeGhost(); }
    const selection = state.selection;
    if (!selection) {
      title.textContent = 'Xüsusiyyətlər';
      body.innerHTML = '<p class="panel-hint">3D-də və ya soldakı ağacda obyekt seçin. Yeni obyekt üçün yuxarıdakı “＋ Əlavə et” menyusundan istifadə edin.</p>';
      appendTotals(body);
      return;
    }
    const adapter = adapters[selection.kind];
    title.textContent = adapter.label(selection.id);
    if (selection.kind === 'building') { api.editor.renderBuildingEditor(body); }
    else if (selection.kind === 'floor') {
      const index = state.model.floors.findIndex((floor) => floor.id === selection.id);
      if (index >= 0) { api.editor.renderFloorEditor(body, state.model.floors[index], index); }
    } else if (selection.kind === 'room') {
      const found = findRoom(selection.id);
      if (found) {
        if (adapter.renderExtra) { adapter.renderExtra(body, found); }
        api.editor.renderRoomEditor(body, found.floor, found.room);
      }
    } else if (selection.kind === 'site') { renderSiteProps(body, findSite(selection.id)); }
    else if (selection.kind === 'dimension') {
      const item = state.model.dimensions.find((dimension) => dimension.id === selection.id);
      body.innerHTML = `<p class="props-big">${escapeHtml(formatMeters(distance3(item.a, item.b)))}</p><p class="panel-hint">Ölçmə aləti ilə yaradılıb. Silmək üçün Del və ya düymə.</p>`;
      body.appendChild(actionRow([['Sil', 'danger', deleteSelection]]));
    } else if (adapter.renderProps) { adapter.renderProps(body, selection.id, { commitModel, field, numberInput, selectInput, actionRow, deleteSelection, duplicate }); }
    appendTotals(body);
  }
  function appendTotals(body) { if (extensions.renderTotals) { extensions.renderTotals(body); } }
  function renderSiteProps(body, object) {
    if (!object) { return; }
    const info = siteTypeInfo(object.type);
    const change = (label, mutate) => { mutate(); commitModel(label); };
    body.appendChild(field('Növ', selectInput(Object.entries(SITE_OBJECT_TYPES).map(([value, typeInfo]) => ({ value, label: typeInfo.group + ' · ' + typeInfo.name })), object.type, (value) => change('Növ dəyişdi', () => { object.type = value; }))));
    body.appendChild(rowOf(
      field('X, m', numberInput(object.x, (value) => change('Mövqe dəyişdi', () => { object.x = round3(value); }), { step: state.gridStep })),
      field('Z, m', numberInput(object.z, (value) => change('Mövqe dəyişdi', () => { object.z = round3(value); }), { step: state.gridStep }))));
    body.appendChild(rowOf(
      field('Fırlanma, °', numberInput(Math.round((Number(object.rotation) || 0) / DEGREE), (value) => change('Fırlanma dəyişdi', () => { object.rotation = round3(value * DEGREE); }), { step: 15 })),
      field('Miqyas', numberInput(object.scale || 1, (value) => change('Miqyas dəyişdi', () => { object.scale = Math.max(0.1, round3(value)); }), { step: 0.1, min: 0.1 }))));
    if (info.resizable) {
      object.props = object.props || {};
      body.appendChild(rowOf(
        field('Uzunluq (X), m', numberInput(object.props.width, (value) => change('Ölçü dəyişdi', () => { object.props.width = Math.max(0.5, value); }), { step: 0.5, min: 0.5 })),
        field('En (Z), m', numberInput(object.props.depth, (value) => change('Ölçü dəyişdi', () => { object.props.depth = Math.max(0.1, value); }), { step: 0.5, min: 0.1 }))));
    }
    if (object.type === 'car' || object.type === 'fence' || object.type === 'lawn') {
      object.props = object.props || {};
      const colorInput = document.createElement('input');
      colorInput.type = 'color';
      colorInput.value = object.props.color || '#2c4f7c';
      colorInput.addEventListener('change', () => change('Rəng dəyişdi', () => { object.props.color = colorInput.value; }));
      body.appendChild(field('Rəng', colorInput));
    }
    if (extensions.renderSiteExtra) { extensions.renderSiteExtra(body, object, { commitModel, field, selectInput }); }
    body.appendChild(actionRow([['Kopyala (Ctrl+D)', '', duplicate], ['Sil (Del)', 'danger', deleteSelection]]));
  }

  /* ---------- Kiçik forma köməkçiləri ---------- */
  function field(labelText, input) { const label = document.createElement('label'); label.className = 'field'; label.textContent = labelText; label.appendChild(input); return label; }
  function rowOf(...children) { const element = document.createElement('div'); element.className = 'field-row'; children.forEach((child) => element.appendChild(child)); return element; }
  function numberInput(value, onChange, extra = {}) {
    const element = document.createElement('input');
    element.type = 'number';
    element.value = value ?? '';
    Object.assign(element, extra);
    element.addEventListener('change', () => { const parsed = Number(element.value); if (Number.isFinite(parsed)) { onChange(parsed); } });
    return element;
  }
  function selectInput(options, selected, onChange) {
    const element = document.createElement('select');
    for (const option of options) { const item = document.createElement('option'); item.value = option.value; item.textContent = option.label; item.selected = option.value === selected; element.appendChild(item); }
    element.addEventListener('change', () => onChange(element.value));
    return element;
  }
  function actionRow(buttons) {
    const row = document.createElement('div');
    row.className = 'button-row';
    for (const [text, className, onClick] of buttons) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'small-button ' + (className || '');
      button.textContent = text;
      button.addEventListener('click', onClick);
      row.appendChild(button);
    }
    return row;
  }

  /* ---------- Alət paneli və "Əlavə et" menyusu ---------- */
  document.querySelectorAll('#mode-switch button').forEach((button) => button.addEventListener('click', () => setMode(button.dataset.mode)));
  document.querySelectorAll('#edit-toolbar [data-tool]').forEach((button) => button.addEventListener('click', () => setTool(button.dataset.tool)));
  $('#undo-button').addEventListener('click', undo);
  $('#redo-button').addEventListener('click', redo);
  $('#delete-button').addEventListener('click', deleteSelection);
  $('#duplicate-button').addEventListener('click', duplicate);
  $('#snap-button').addEventListener('click', () => { state.snapEnabled = !state.snapEnabled; updateToolButtons(); setStatus(state.snapEnabled ? 'Snap açıqdır: tor ' + formatMeters(state.gridStep) + ' və divarlar' : 'Snap söndürüldü'); });
  $('#grid-select').addEventListener('change', (event) => { state.gridStep = Number(event.target.value); setStatus('Tor addımı: ' + formatMeters(state.gridStep)); });
  $('#tree-search').addEventListener('input', () => renderTree());
  const addMenu = $('#add-menu');
  function renderAddMenu() {
    const groups = {};
    for (const [type, info] of Object.entries(SITE_OBJECT_TYPES)) { (groups[info.group] = groups[info.group] || []).push([type, info]); }
    addMenu.innerHTML = '';
    for (const extra of (extensions.addMenuSections ? extensions.addMenuSections() : [])) { appendMenuSection(extra.title, extra.items); }
    for (const [groupName, items] of Object.entries(groups)) {
      appendMenuSection('Ərazi · ' + groupName, items.map(([type, info]) => ({ label: info.name, action: () => addSiteObject(type) })));
    }
  }
  function appendMenuSection(title, items) {
    const heading = document.createElement('div');
    heading.className = 'menu-heading';
    heading.textContent = title;
    addMenu.appendChild(heading);
    for (const item of items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'menu-item';
      button.textContent = item.label;
      if (item.title) { button.title = item.title; }
      button.addEventListener('click', () => { addMenu.hidden = true; item.action(); });
      addMenu.appendChild(button);
    }
  }
  $('#add-button').addEventListener('click', (event) => { event.stopPropagation(); renderAddMenu(); addMenu.hidden = !addMenu.hidden; });
  document.addEventListener('click', (event) => { if (!addMenu.hidden && !addMenu.contains(event.target)) { addMenu.hidden = true; } });
  $('#json-button').addEventListener('click', () => api.editor.openJson());

  /* ---------- Klaviatura ---------- */
  window.addEventListener('keydown', (event) => {
    const tag = (event.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') { return; }
    const key = event.key.toLowerCase();
    if (key === 'm' && !event.ctrlKey && !event.metaKey && !event.altKey && !(api.tour && api.tour.isRunning())) { setMode(state.mode === 'edit' ? 'view' : 'edit'); event.preventDefault(); return; }
    if (state.mode !== 'edit') { return; }
    const control = event.ctrlKey || event.metaKey;
    if (control && key === 'z' && !event.shiftKey) { undo(); event.preventDefault(); return; }
    if (control && (key === 'y' || (key === 'z' && event.shiftKey))) { redo(); event.preventDefault(); return; }
    if (control && key === 'c') { copySelection(); event.preventDefault(); return; }
    if (control && key === 'v') { paste(); event.preventDefault(); return; }
    if (control && key === 'd') { duplicate(); event.preventDefault(); return; }
    if (control || event.altKey) { return; }
    if (key === 'delete' || key === 'backspace') { deleteSelection(); event.preventDefault(); return; }
    if (key === 'w') { setTool('translate'); }
    else if (key === 'e') { setTool('rotate'); }
    else if (key === 's') { setTool('scale'); }
    else if (key === 'd') { setTool('measure'); }
    else if (key === 'v') { setTool('select'); }
    else if (key === 'g') { $('#snap-button').click(); }
    else if (extensions.handleKey) { extensions.handleKey(key, event, { setTool }); }
  });
  /* Esc: ölçməni ləğv et → aləti sıfırla → seçimi götür. true — Esc istifadə olundu */
  function handleEscape() {
    if (state.mode !== 'edit') { return false; }
    if (extensions.handleEscape && extensions.handleEscape()) { return true; }
    if (measureStart) { measureStart = null; rubberBand.clear(); setStatus('Ölçmə ləğv edildi'); return true; }
    if (state.tool === 'measure') { setTool('translate'); return true; }
    if (state.selection) { select(null); return true; }
    return true;
  }

  /* Model tamamilə dəyişəndə (yeni analiz, import, nümunə) */
  function onModelReplaced(options = {}) {
    if (!options.fromHistory) { history.reset(state.model); state.selection = null; }
    for (const listener of listeners.modelChanged) { listener('replaced'); }
    renderSavedDimensions();
    placeGhost();
    renderTree();
    renderProps();
  }

  /* Kadr başına: seçim qutusu mərtəbə hərəkətini izləyir */
  function update() {
    if (state.mode !== 'edit' || !state.selection || transform.dragging) { return; }
    if (state.selection.kind === 'room' || state.selection.kind === 'floor') {
      const bounds = selectionBounds();
      if (bounds && bounds.center.distanceTo(ghost.position) > 0.01) { ghost.position.copy(bounds.center); showSelectionDimensions(); }
    }
  }

  history.reset(state.model);
  return {
    isActive: () => state.mode === 'edit',
    setMode, setTool, select, undo, redo, deleteSelection, copySelection, paste, duplicate, addSiteObject,
    handleClick, handleHover, handleEscape, commitModel, recordExternalChange, onModelReplaced, update,
    renderTree, renderProps, setStatus, snapSegments, snappedGroundPoint, pointOnGround, activeFloorForPlacement, placeGhost,
    history, adapters, on: (name, listener) => listeners[name].push(listener),
    transform, isValidModel
  };
}

function round3(value) { return Math.round(value * 1000) / 1000; }
function distance3(first, second) { return Math.hypot(first.x - second.x, (first.y || 0) - (second.y || 0), first.z - second.z); }
