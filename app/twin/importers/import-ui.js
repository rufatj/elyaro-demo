/* Plan importu interfeysi (Mərhələ 6): DXF (layer rolları, vahid, blok → kataloq cədvəli), IFC (mərtəbələr, otaqlar, divarlar),
   PNG/JPG/PDF altlığı (iki nöqtə ilə miqyas kalibrləməsi, üstündən divar çəkmək, eksperimental divar tanıma). */
import * as THREE from 'three';
import { loadDxfParser, summarizeDxf, convertDxf, UNIT_LABELS, DEFAULT_BLOCK_MAP } from './dxf.js';
import { readIfc } from './ifc.js';
import { detectWallSegments, pixelSegmentsToWalls } from './wall-detect.js';
import { EQUIPMENT_CATALOG } from '../data/equipment-catalog.js';
import { createId, createRoom } from '../model.js';
import { freezeFloorPlan } from '../editor/plan.js';
import { escapeHtml, formatNumber } from '../story.js';

const $ = (selector) => document.querySelector(selector);
const BLOCK_MAP_KEY = 'theta-dxf-block-map';
const ROLE_OPTIONS = [['wall', 'Divar'], ['door', 'Qapı'], ['window', 'Pəncərə'], ['room', 'Otaq konturu'], ['device', 'Cihaz blokları'], ['ignore', 'Nəzərə alma']];

export function createImportUi(api) {
  const { state, stage, building } = api;
  let core = null;
  let dxfState = null;
  let ifcState = null;
  let underlay = null;
  let calibration = null;

  function blockMap() {
    try { const saved = JSON.parse(localStorage.getItem(BLOCK_MAP_KEY)); if (Array.isArray(saved) && saved.length) { return saved; } } catch (error) { /* keç */ }
    return DEFAULT_BLOCK_MAP.map((entry) => ({ ...entry }));
  }
  function saveBlockMap(map) { try { localStorage.setItem(BLOCK_MAP_KEY, JSON.stringify(map)); } catch (error) { /* keç */ } }
  function setStatus(text, kind) { const element = $('#import-status'); element.textContent = text; element.className = 'modal-status ' + (kind || ''); }
  function floorOptions(includeNew = true) {
    const options = includeNew ? ['<option value="__new">➕ Yeni mərtəbə (tövsiyə olunur)</option>'] : [];
    for (let index = state.model.floors.length - 1; index >= 0; index -= 1) { const floor = state.model.floors[index]; options.push(`<option value="${escapeHtml(floor.id)}">${escapeHtml(floor.name)}</option>`); }
    return options.join('');
  }
  function open(tab = 'dxf') {
    $('#import-modal').hidden = false;
    switchTab(tab);
    setStatus('Fayl seçin. Hər idxal bir addımdır — Ctrl+Z ilə geri qaytarılır.');
  }
  function switchTab(tab) {
    document.querySelectorAll('#import-tabs button').forEach((button) => button.classList.toggle('on', button.dataset.tab === tab));
    document.querySelectorAll('.import-pane').forEach((pane) => { pane.hidden = pane.dataset.pane !== tab; });
    if (tab === 'image') { renderUnderlayControls(); }
  }

  /* ---------- DXF ---------- */
  async function loadDxf(file) {
    setStatus('DXF oxunur…');
    try {
      const Parser = await loadDxfParser();
      const dxf = new Parser().parseSync(await file.text());
      const summary = summarizeDxf(dxf);
      dxfState = { dxf, summary, fileName: file.name, roles: Object.fromEntries(summary.layers.map((layer) => [layer.name, layer.role])), units: summary.units || 'mm', map: blockMap() };
      renderDxf();
      setStatus(`Oxundu: ${summary.layers.length} layer, ${summary.blocks.length} blok növü. Vahid ${summary.units ? '$INSUNITS-dən təyin olundu' : 'tapılmadı — seçin'}.`, 'ok');
    } catch (error) { setStatus('DXF oxunmadı: ' + error.message, 'error'); }
  }
  function renderDxf() {
    const body = $('#dxf-body');
    if (!dxfState) { body.innerHTML = ''; return; }
    const catalogOptions = (selected) => EQUIPMENT_CATALOG.items.map((item) => `<option value="${item.id}" ${item.id === selected ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('');
    const preview = convertDxf(dxfState.dxf, { units: dxfState.units, roles: dxfState.roles, blockMap: dxfState.map });
    body.innerHTML = `
      <div class="import-grid">
        <label class="field">Vahid<select id="dxf-units">${Object.entries(UNIT_LABELS).map(([value, label]) => `<option value="${value}" ${value === dxfState.units ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <label class="field">Hədəf mərtəbə<select id="dxf-floor">${floorOptions()}</select></label>
        <label class="field checkbox-field"><input type="checkbox" id="dxf-resize"> Binanın enini/uzunluğunu plana uyğunlaşdır</label>
      </div>
      <h4 class="props-subtitle">Layer-lər</h4>
      <table class="import-table"><thead><tr><th>Layer</th><th>Obyekt</th><th>Rol</th></tr></thead><tbody>
        ${dxfState.summary.layers.map((layer) => `<tr><td>${escapeHtml(layer.name)}</td><td>${layer.count} <small>${escapeHtml(Object.entries(layer.types).map(([type, count]) => type + '×' + count).join(', '))}</small></td><td><select data-layer="${escapeHtml(layer.name)}">${ROLE_OPTIONS.map(([value, label]) => `<option value="${value}" ${dxfState.roles[layer.name] === value ? 'selected' : ''}>${label}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table>
      <h4 class="props-subtitle">Blok adı → kataloq (redaktə olunur, yadda saxlanılır)</h4>
      <table class="import-table" id="block-map"><thead><tr><th>Blok adı şablonu (regex)</th><th>Kataloq cihazı</th><th></th></tr></thead><tbody>
        ${dxfState.map.map((entry, index) => `<tr><td><input type="text" data-map-pattern="${index}" value="${escapeHtml(entry.pattern)}"></td><td><select data-map-catalog="${index}">${catalogOptions(entry.catalogId)}</select></td><td><button type="button" class="small-button danger" data-map-remove="${index}">✕</button></td></tr>`).join('')}
      </tbody></table>
      <div class="button-row"><button type="button" class="small-button" id="map-add">＋ Sətir</button><button type="button" class="small-button" id="map-reset">Defolta qaytar</button></div>
      <div class="import-preview">Önizləmə: <b>${preview.stats.walls}</b> divar · <b>${preview.stats.openings}</b> qapı/pəncərə · <b>${preview.stats.rooms}</b> otaq · <b>${preview.stats.devices}</b> cihaz/rozetka/panel${preview.bounds ? ` · ölçü ${formatNumber(preview.bounds.width, 1)} × ${formatNumber(preview.bounds.depth, 1)} m` : ''}
        ${preview.unmatchedBlocks.length ? `<br><span class="warn-text">Uyğunlaşmayan bloklar: ${escapeHtml(preview.unmatchedBlocks.map((block) => block.name + ' ×' + block.count).join(', '))} — cədvələ şablon əlavə edin</span>` : ''}</div>
      <div class="button-row"><button type="button" class="tool accent" id="dxf-apply" ${preview.stats.walls || preview.stats.rooms ? '' : 'disabled'}>İdxal et</button></div>`;
    body.querySelector('#dxf-units').addEventListener('change', (event) => { dxfState.units = event.target.value; renderDxf(); });
    body.querySelectorAll('[data-layer]').forEach((select) => select.addEventListener('change', () => { dxfState.roles[select.dataset.layer] = select.value; renderDxf(); }));
    body.querySelectorAll('[data-map-pattern]').forEach((input) => input.addEventListener('change', () => { dxfState.map[Number(input.dataset.mapPattern)].pattern = input.value; saveBlockMap(dxfState.map); renderDxf(); }));
    body.querySelectorAll('[data-map-catalog]').forEach((select) => select.addEventListener('change', () => { dxfState.map[Number(select.dataset.mapCatalog)].catalogId = select.value; saveBlockMap(dxfState.map); renderDxf(); }));
    body.querySelectorAll('[data-map-remove]').forEach((button) => button.addEventListener('click', () => { dxfState.map.splice(Number(button.dataset.mapRemove), 1); saveBlockMap(dxfState.map); renderDxf(); }));
    body.querySelector('#map-add').addEventListener('click', () => { dxfState.map.push({ pattern: 'YENI_BLOK', catalogId: 'desktop-pc' }); saveBlockMap(dxfState.map); renderDxf(); });
    body.querySelector('#map-reset').addEventListener('click', () => { dxfState.map = DEFAULT_BLOCK_MAP.map((entry) => ({ ...entry })); saveBlockMap(dxfState.map); renderDxf(); });
    body.querySelector('#dxf-apply').addEventListener('click', applyDxf);
  }
  function targetFloor(selectValue, nameHint) {
    if (selectValue !== '__new') { return state.model.floors.find((floor) => floor.id === selectValue); }
    const floors = state.model.floors;
    const roofIndex = floors.findIndex((floor) => floor.kind === 'roof');
    const number = floors.filter((floor) => !floor.underground && floor.kind !== 'roof').length;
    const floor = { id: createId('floor'), name: 'İdxal: ' + nameHint, shortName: 'İ' + number, kind: 'office', rooms: [] };
    if (roofIndex >= 0) { floors.splice(roofIndex, 0, floor); } else { floors.push(floor); }
    return floor;
  }
  function applyDxf() {
    const selectValue = $('#dxf-floor').value;
    const resize = $('#dxf-resize').checked;
    const result = convertDxf(dxfState.dxf, { units: dxfState.units, roles: dxfState.roles, blockMap: dxfState.map, createId });
    if (resize && result.bounds) {
      state.model.building.footprintWidth = Math.max(16, Math.ceil(result.bounds.width + 2));
      state.model.building.footprintDepth = Math.max(12, Math.ceil(result.bounds.depth + 2));
    }
    const floor = targetFloor(selectValue, dxfState.fileName);
    floor.plan = { walls: result.walls, openings: result.openings };
    if (result.rooms.length) {
      floor.rooms = result.rooms.map((room) => {
        const created = createRoom(room.name, 'cabinet', Math.max(room.area, 1), 0, { rect: room.rect, visualStyle: 'cabinet' });
        created.area = room.area;
        if (room.polygon) { created.polygon = room.polygon; }
        created.devices = room.devices.map((device) => ({ id: createId('device'), name: (EQUIPMENT_CATALOG.items.find((item) => item.id === device.catalogId) || {}).name || device.catalogId, catalogId: device.catalogId, quantity: 1, position: device.position, rotation: device.rotation, powerSource: 'building', importedFrom: device.blockName }));
        return created;
      });
    } else if (!floor.rooms.length) {
      floor.rooms = [createRoom('İdxal olunmuş sahə', 'open-office', (result.bounds ? result.bounds.width * result.bounds.depth : 100), 0, { rect: { x: 0, z: 0, width: result.bounds ? result.bounds.width : 10, depth: result.bounds ? result.bounds.depth : 10 } })];
    }
    for (const panel of result.panels) { state.model.electrical.panels.push({ id: createId('panel'), name: 'Panel (' + panel.blockName + ')', catalogId: panel.catalogId, floorId: floor.id, ratedAmps: 40, phases: 1, position: panel.position, rotation: panel.rotation }); }
    const firstPanel = state.model.electrical.panels.find((panel) => panel.floorId === floor.id);
    for (const outlet of result.outlets) { state.model.electrical.outlets.push({ id: createId('outlet'), name: 'Rozetka (' + outlet.blockName + ')', catalogId: outlet.catalogId, kind: 'socket', floorId: floor.id, ratedAmps: 16, parentId: firstPanel ? firstPanel.id : null, position: outlet.position, rotation: outlet.rotation }); }
    core.commitModel(`DXF idxal edildi: ${result.stats.walls} divar, ${result.stats.rooms} otaq, ${result.stats.openings} açırım, ${result.stats.devices} cihaz`);
    $('#import-modal').hidden = true;
    const index = state.model.floors.findIndex((item) => item.id === floor.id);
    state.selectedFloorIndex = index;
    api.setViewMode('floor');
    if (!state.planView) { api.setPlanView(true); } else { api.focusPlanFloor(); }
    core.select('floor', floor.id);
    core.setStatus(`DXF idxal edildi → ${floor.name}${result.unmatchedBlocks.length ? ' · uyğunlaşmayan bloklar: ' + result.unmatchedBlocks.map((block) => block.name).join(', ') : ''}`);
    window.__lastImport = { kind: 'dxf', floorId: floor.id, stats: result.stats, unmatched: result.unmatchedBlocks };
  }

  /* ---------- IFC ---------- */
  async function loadIfcFile(file) {
    setStatus('IFC oxunur (web-ifc yüklənir, ilk dəfə bir neçə saniyə)…');
    try {
      const data = await readIfc(new Uint8Array(await file.arrayBuffer()));
      ifcState = { ...data, fileName: file.name };
      $('#ifc-body').innerHTML = `<table class="import-table"><thead><tr><th>Mərtəbə (IfcBuildingStorey)</th><th>Hündürlük</th><th>Divar</th><th>Otaq</th></tr></thead><tbody>
        ${data.storeys.map((storey) => `<tr><td>${escapeHtml(storey.name)}${storey.elevation < -0.5 ? ' <span class="badge">yeraltı</span>' : ''}</td><td>${formatNumber(storey.elevation, 2)} m</td><td>${storey.walls.length}</td><td>${storey.spaces.length}</td></tr>`).join('')}</tbody></table>
        <label class="field checkbox-field"><input type="checkbox" id="ifc-resize"> Binanın enini/uzunluğunu modelə uyğunlaşdır</label>
        <div class="button-row"><button type="button" class="tool accent" id="ifc-apply" ${data.storeys.length ? '' : 'disabled'}>İdxal et (yeni mərtəbələr kimi)</button></div>`;
      $('#ifc-apply').addEventListener('click', applyIfc);
      setStatus(`Oxundu: ${data.stats.storeys} mərtəbə, ${data.stats.walls} divar, ${data.stats.spaces} otaq.`, 'ok');
    } catch (error) { setStatus('IFC oxunmadı: ' + error.message, 'error'); }
  }
  function applyIfc() {
    const data = ifcState;
    const bounds = data.bounds || { minX: 0, maxX: 10, minZ: 0, maxZ: 10 };
    const shiftX = -(bounds.minX + bounds.maxX) / 2; const shiftZ = -(bounds.minZ + bounds.maxZ) / 2;
    if ($('#ifc-resize').checked) {
      state.model.building.footprintWidth = Math.max(16, Math.ceil(bounds.maxX - bounds.minX + 2));
      state.model.building.footprintDepth = Math.max(12, Math.ceil(bounds.maxZ - bounds.minZ + 2));
    }
    const round = (value) => Math.round(value * 1000) / 1000;
    const created = [];
    for (const storey of data.storeys) {
      const underground = storey.elevation < -0.5;
      if (underground && state.model.floors.filter((floor) => floor.underground).length >= 3) { continue; }
      const floor = {
        id: createId('floor'), name: 'IFC: ' + storey.name, shortName: underground ? '−' + (state.model.floors.filter((item) => item.underground).length + 1) : 'I' + (created.length + 1),
        kind: underground ? 'basement' : 'office', underground,
        plan: { walls: storey.walls.map((wall) => ({ id: createId('wall'), x1: round(wall.x1 + shiftX), z1: round(wall.z1 + shiftZ), x2: round(wall.x2 + shiftX), z2: round(wall.z2 + shiftZ), thickness: round(Math.max(0.05, Math.min(1, wall.thickness))) })), openings: [] },
        rooms: storey.spaces.map((space) => { const room = createRoom(space.name, 'cabinet', Math.max(1, space.rect.width * space.rect.depth), 0, { rect: { x: round(space.rect.x + shiftX), z: round(space.rect.z + shiftZ), width: round(space.rect.width), depth: round(space.rect.depth) }, visualStyle: 'cabinet' }); room.area = round(space.rect.width * space.rect.depth); return room; })
      };
      if (!floor.rooms.length) { floor.rooms = [createRoom('Sahə', 'corridor', 50, 0, { rect: { x: 0, z: 0, width: 6, depth: 6 } })]; }
      if (underground) { state.model.floors.unshift(floor); }
      else { const roofIndex = state.model.floors.findIndex((item) => item.kind === 'roof'); if (roofIndex >= 0) { state.model.floors.splice(roofIndex, 0, floor); } else { state.model.floors.push(floor); } }
      created.push(floor);
    }
    core.commitModel(`IFC idxal edildi: ${created.length} mərtəbə, ${data.stats.walls} divar, ${data.stats.spaces} otaq`);
    $('#import-modal').hidden = true;
    if (created.length) { core.select('floor', created[created.length - 1].id, { focus: true }); }
    window.__lastImport = { kind: 'ifc', floors: created.map((floor) => ({ name: floor.name, level: floor.level, walls: floor.plan.walls.length, rooms: floor.rooms.length, underground: Boolean(floor.underground) })) };
  }

  /* ---------- Şəkil / PDF altlığı ---------- */
  async function loadImage(file) {
    setStatus('Fayl oxunur…');
    try {
      let canvas;
      if (/pdf$/i.test(file.name) || file.type === 'application/pdf') {
        const pdfjs = await import(new URL('../../vendor/pdfjs/pdf.min.mjs', import.meta.url).href);
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
        const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: Math.min(3, 2000 / page.getViewport({ scale: 1 }).width) });
        canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      } else {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
        canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      }
      placeUnderlay(canvas, file.name);
      setStatus('Altlıq yerləşdirildi. İndi "Kalibrlə" ilə miqyası iki nöqtə üzrə təyin edin, sonra üstündən divar çəkin (A).', 'ok');
    } catch (error) { setStatus('Fayl oxunmadı: ' + error.message, 'error'); }
  }
  function placeUnderlay(canvas, name) {
    removeUnderlay();
    if (state.viewMode !== 'floor') { state.selectedFloorIndex = Math.max(0, state.model.floors.findIndex((floor) => floor.kind === 'ground')); api.setViewMode('floor'); }
    if (!state.planView) { api.setPlanView(true); }
    const floor = state.model.floors[state.selectedFloorIndex];
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const widthMeters = Number(state.model.building.footprintWidth) || 60;
    const heightMeters = widthMeters * canvas.height / canvas.width;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.renderOrder = 6;
    stage.scene.add(mesh);
    underlay = { mesh, canvas, name, floorId: floor.id, widthMeters, heightMeters, centerX: 0, centerZ: 0, opacity: 0.75 };
    updateUnderlayTransform();
    renderUnderlayControls();
  }
  function updateUnderlayTransform() {
    if (!underlay) { return; }
    underlay.mesh.scale.set(underlay.widthMeters, underlay.heightMeters, 1);
    underlay.mesh.position.x = underlay.centerX;
    underlay.mesh.position.z = underlay.centerZ;
    underlay.mesh.material.opacity = underlay.opacity;
  }
  function removeUnderlay() {
    if (!underlay) { return; }
    stage.scene.remove(underlay.mesh);
    underlay.mesh.geometry.dispose(); underlay.mesh.material.map.dispose(); underlay.mesh.material.dispose();
    underlay = null;
    renderUnderlayControls();
  }
  function renderUnderlayControls() {
    const body = $('#image-body');
    if (!body) { return; }
    if (!underlay) { body.innerHTML = '<p class="panel-hint">PNG, JPG və ya PDF (1-ci səhifə) seçin — mərtəbənin altında altlıq kimi yerləşəcək.</p>'; return; }
    const metersPerPixel = underlay.widthMeters / underlay.canvas.width;
    body.innerHTML = `<p class="panel-hint">${escapeHtml(underlay.name)} · ${underlay.canvas.width} × ${underlay.canvas.height} px · miqyas ${formatNumber(metersPerPixel * 100, 2)} sm/px · ${formatNumber(underlay.widthMeters, 1)} × ${formatNumber(underlay.heightMeters, 1)} m${calibration && calibration.done ? ' · <b>kalibrlənib</b>' : ''}</p>
      <label class="field">Şəffaflıq<input type="range" id="underlay-opacity" min="0.1" max="1" step="0.05" value="${underlay.opacity}"></label>
      ${calibration && calibration.points && calibration.points.length === 2 && !calibration.done ? `<div class="calibration-form"><label class="field">İki nöqtə arasındakı real məsafə, m<input type="number" id="calibration-distance" min="0.1" step="0.01" placeholder="məs. 12,5"></label><button type="button" class="tool accent" id="calibration-apply">Miqyası tətbiq et</button></div>` : ''}
      <div class="button-row">
        <button type="button" class="tool" id="underlay-calibrate">📏 Kalibrlə (2 nöqtə)</button>
        <button type="button" class="tool" id="underlay-draw">▭ Üstündən divar çək</button>
        <button type="button" class="tool" id="underlay-detect" title="Eksperimental: şəkildəki üfüqi/şaquli qalın xətlər divara çevrilir; nəticəni yoxlayıb düzəldin">🧪 Eksperimental: divarları tanı</button>
        <button type="button" class="tool danger-tool" id="underlay-remove">Altlığı sil</button>
      </div>`;
    body.querySelector('#underlay-opacity').addEventListener('input', (event) => { underlay.opacity = Number(event.target.value); updateUnderlayTransform(); });
    body.querySelector('#underlay-calibrate').addEventListener('click', startCalibration);
    body.querySelector('#underlay-draw').addEventListener('click', () => { $('#import-modal').hidden = true; core.setTool('wall'); });
    body.querySelector('#underlay-detect').addEventListener('click', detectWalls);
    body.querySelector('#underlay-remove').addEventListener('click', removeUnderlay);
    const apply = body.querySelector('#calibration-apply');
    if (apply) { apply.addEventListener('click', applyCalibration); body.querySelector('#calibration-distance').focus(); }
  }
  function startCalibration() {
    calibration = { points: [], done: false };
    $('#import-modal').hidden = true;
    core.setTool('calibrate');
    core.setStatus('Kalibrləmə: altlıqda uzunluğu məlum olan xəttin birinci ucunu klikləyin (snapsız)');
  }
  function applyCalibration() {
    const real = Number(String($('#calibration-distance').value).replace(',', '.'));
    if (!(real > 0) || !calibration || calibration.points.length < 2) { setStatus('Real məsafəni metrlə yazın', 'error'); return; }
    const [a, b] = calibration.points;
    const measured = Math.hypot(b.x - a.x, b.z - a.z);
    const factor = real / measured;
    /* Altlıq birinci nöqtə ətrafında miqyaslanır ki, həmin nöqtə yerində qalsın */
    underlay.centerX = a.x + (underlay.centerX - a.x) * factor;
    underlay.centerZ = a.z + (underlay.centerZ - a.z) * factor;
    underlay.widthMeters *= factor; underlay.heightMeters *= factor;
    calibration.done = true;
    updateUnderlayTransform();
    renderUnderlayControls();
    setStatus(`Kalibrləndi: ölçülən ${formatNumber(measured, 2)} m → real ${formatNumber(real, 2)} m (×${formatNumber(factor, 3)}). İndi üstündən divar çəkə bilərsiniz.`, 'ok');
    window.__lastCalibration = { measured, real, factor, widthMeters: underlay.widthMeters };
  }
  function detectWalls() {
    const floor = state.model.floors.find((item) => item.id === underlay.floorId);
    if (!floor) { return; }
    const context = underlay.canvas.getContext('2d');
    const imageData = context.getImageData(0, 0, underlay.canvas.width, underlay.canvas.height);
    const segments = detectWallSegments(imageData);
    const walls = pixelSegmentsToWalls(segments, { width: underlay.canvas.width, height: underlay.canvas.height, metersPerPixel: underlay.widthMeters / underlay.canvas.width, centerX: underlay.centerX, centerZ: underlay.centerZ }, createId);
    if (!floor.plan) { freezeFloorPlan(floor, building.dimensions(), createId); floor.plan.walls = []; floor.plan.openings = []; }
    floor.plan.walls.push(...walls);
    core.commitModel(`Eksperimental divar tanıma: ${walls.length} divar (yoxlayıb düzəldin)`);
    setStatus(`${walls.length} divar tanındı (eksperimental). Səhv divarları seçib Del ilə silin, Ctrl+Z hamısını geri qaytarır.`, 'ok');
    window.__lastDetection = { walls: walls.length };
  }

  /* Kalibrləmə klikləri (redaktor nüvəsinin alət genişləndirməsi) */
  function handleToolClick(event, context) {
    if (state.tool !== 'calibrate') { return false; }
    const point = context.pointOnGround(event);
    if (!point || !calibration) { return true; }
    calibration.points.push({ x: point.x, z: point.z });
    if (calibration.points.length === 1) { core.setStatus('Kalibrləmə: ikinci ucu klikləyin'); return true; }
    core.setTool('translate');
    open('image');
    setStatus('İki nöqtə seçildi — real məsafəni yazın və "Miqyası tətbiq et" basın.');
    return true;
  }

  /* Altlıq seçilmiş mərtəbənin döşəməsi ilə hərəkət edir */
  function update() {
    if (!underlay) { return; }
    const index = state.model.floors.findIndex((floor) => floor.id === underlay.floorId);
    const floorEntry = building.floors[index];
    underlay.mesh.visible = Boolean(floorEntry && floorEntry.group.visible && !floorEntry.liftAway);
    if (floorEntry) { underlay.mesh.position.y = floorEntry.currentY + 0.4; }
  }

  function installUi() {
    $('#import-button').addEventListener('click', () => open('dxf'));
    document.querySelectorAll('#import-tabs button').forEach((button) => button.addEventListener('click', () => switchTab(button.dataset.tab)));
    $('#dxf-file').addEventListener('change', (event) => { if (event.target.files[0]) { loadDxf(event.target.files[0]); } });
    $('#ifc-file').addEventListener('change', (event) => { if (event.target.files[0]) { loadIfcFile(event.target.files[0]); } });
    $('#image-file').addEventListener('change', (event) => { if (event.target.files[0]) { loadImage(event.target.files[0]); } });
  }

  return {
    extensions: { handleToolClick, onToolChange: (tool, { setStatus: status }) => { if (tool === 'calibrate') { status('Kalibrləmə: birinci nöqtəni klikləyin'); } } },
    attach(editorCore) { core = editorCore; installUi(); },
    open, update, removeUnderlay, get underlay() { return underlay; }
  };
}
