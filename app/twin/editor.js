/* Redaktə formaları: bina parametrləri, mərtəbələr, otaq tipləri, otaq və cihazlar, JSON import/export.
   Hər dəyişiklik localStorage-da saxlanılır və redaktor nüvəsinin (editor/core.js) undo tarixçəsinə yazılır. */
import { escapeHtml, formatNumber } from './story.js';
import { saveModel, isValidModel, normalizeModel } from './model.js';

const $ = (selector) => document.querySelector(selector);

export function createEditor(api, helpers) {
  const { setModel, VISUAL_STYLES, createId, createRoom, createDevice, createSampleModel, buildModelFromAnalysis, defaultBuildingParameters } = helpers;

  /* Dəyişikliyi tətbiq et: modeli saxla, səhnəni yenidən qur, seçimi qoru */
  function commit() {
    const state = api.state;
    const selectedRoomId = state.selectedRoomId;
    const floorIndex = state.selectedFloorIndex;
    saveModel(state.model);
    api.building.build(state.model);
    api.building.setLayout(state.viewMode, state.explode, state.viewMode === 'floor' ? floorIndex : -1);
    if (selectedRoomId && api.building.roomEntries.has(selectedRoomId)) { api.building.setSelected(selectedRoomId); } else { state.selectedRoomId = null; }
    document.getElementById('building-title').textContent = state.model.building.name;
    api.refresh();
    api.renderDetailPanel();
    if (api.core) { api.core.recordExternalChange('Xüsusiyyət dəyişdi'); }
    if (window.parent && window.parent !== window) { window.parent.postMessage({ type: 'theta-model-changed' }, '*'); }
  }

  function field(labelText, input) {
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = labelText;
    label.appendChild(input);
    return label;
  }
  function input(type, value, onChange, extra = {}) {
    const element = document.createElement('input');
    element.type = type;
    element.value = value ?? '';
    for (const [key, attribute] of Object.entries(extra)) { element[key] = attribute; }
    element.addEventListener('change', () => onChange(type === 'number' ? Number(element.value) : element.value));
    return element;
  }
  function select(options, selected, onChange) {
    const element = document.createElement('select');
    for (const option of options) {
      const optionElement = document.createElement('option');
      optionElement.value = option.value;
      optionElement.textContent = option.label;
      optionElement.selected = option.value === selected;
      element.appendChild(optionElement);
    }
    element.addEventListener('change', () => onChange(element.value));
    return element;
  }
  function row(...children) { const element = document.createElement('div'); element.className = 'field-row'; children.forEach((child) => element.appendChild(child)); return element; }
  function button(text, className, onClick) { const element = document.createElement('button'); element.type = 'button'; element.className = className || 'small-button'; element.textContent = text; element.addEventListener('click', onClick); return element; }
  function section(title, actions) {
    const element = document.createElement('div');
    element.className = 'editor-section';
    const heading = document.createElement('h4');
    heading.textContent = title;
    if (actions) { heading.appendChild(actions); }
    element.appendChild(heading);
    return element;
  }

  function selectRoomInEditor(roomId) { if (api.core && api.core.isActive()) { api.core.select('room', roomId); } else { api.selectRoom(roomId, false); } }

  /* ---------- Bina xüsusiyyətləri (redaktə rejimində "Bina" seçiləndə sağ panel) ---------- */
  function renderBuildingEditor(body) {
    const model = api.state.model;
    const buildingSection = section('Bina');
    buildingSection.appendChild(field('Ad', input('text', model.building.name, (value) => { model.building.name = value; commit(); })));
    buildingSection.appendChild(row(
      field('Şəhər', input('text', model.building.city, (value) => { model.building.city = value; commit(); })),
      field('Ümumi sahə, m²', input('number', model.building.totalArea, (value) => { model.building.totalArea = value; commit(); }, { min: 100 }))));
    buildingSection.appendChild(row(
      field('En, m', input('number', model.building.footprintWidth, (value) => { model.building.footprintWidth = Math.max(16, value); commit(); api.resetCamera(); }, { min: 16 })),
      field('Uzunluq, m', input('number', model.building.footprintDepth, (value) => { model.building.footprintDepth = Math.max(12, value); commit(); api.resetCamera(); }, { min: 12 }))));
    buildingSection.appendChild(field('Mərtəbə hündürlüyü, m', input('number', model.building.floorHeight, (value) => { model.building.floorHeight = Math.max(3, value); commit(); }, { min: 3, step: 0.1 })));
    body.appendChild(buildingSection);

    const liftSection = section('Lift sistemi');
    model.building.elevators = model.building.elevators || { count: 2, powerKw: 15, hoursPerDay: 8, powerSource: 'building' };
    liftSection.appendChild(row(
      field('Lift sayı', input('number', model.building.elevators.count, (value) => { model.building.elevators.count = Math.max(0, Math.min(2, Math.round(value))); commit(); }, { min: 0, max: 2 })),
      field('Bir liftin gücü, kW', input('number', model.building.elevators.powerKw, (value) => { model.building.elevators.powerKw = Math.max(1, value); commit(); }, { min: 1, step: 0.5 }))));
    liftSection.appendChild(row(
      field('İş saatı / gün', input('number', model.building.elevators.hoursPerDay, (value) => { model.building.elevators.hoursPerDay = Math.max(0, Math.min(24, value)); commit(); }, { min: 0, max: 24, step: 0.5 })),
      field('Sayğac', select([{ value: 'building', label: 'Bina sayğacı' }, { value: 'city', label: 'Dövlət / şəhər xətti' }], model.building.elevators.powerSource, (value) => { model.building.elevators.powerSource = value; commit(); }))));
    liftSection.appendChild(row(
      field('Mərkəzdən X, m', input('number', model.building.elevators.x || 0, (value) => { model.building.elevators.x = value; commit(); }, { step: 0.5 })),
      field('Mərkəzdən Z, m', input('number', model.building.elevators.z || 0, (value) => { model.building.elevators.z = value; commit(); }, { step: 0.5 }))));
    liftSection.appendChild(field('Lift lobbisinin dərinliyi, m', input('number', model.building.elevators.lobbyDepth || 5, (value) => { model.building.elevators.lobbyDepth = Math.max(3, Math.min(10, value)); commit(); }, { min: 3, max: 10, step: 0.5 })));
    const liftHint = document.createElement('p'); liftHint.className = 'panel-hint'; liftHint.textContent = 'Lift kabinələri, şaquli elektrik xətti və enerji sərfi modelə avtomatik əlavə olunur.'; liftSection.appendChild(liftHint);
    body.appendChild(liftSection);

    const autoSection = section('Analizdən avtomatik qurulma');
    const parameters = api.state.parameters;
    autoSection.appendChild(field('Ofis mərtəbələrinin sayı', input('number', parameters.officeFloors, (value) => { parameters.officeFloors = Math.max(1, Math.min(20, value)); }, { min: 1, max: 20 })));
    const hint = document.createElement('p');
    hint.className = 'panel-hint';
    hint.style.margin = '0 0 6px';
    hint.textContent = 'Hər anomaliya növü uyğun zonaya çevrilir: çiller və AHU → dam, qazanxana və server → zirzəmi, iş vaxtından kənar israf → açıq ofislər, fərdi qızdırıcı → kabinetlər. Otaq adları və cihazlar avadanlıq faylından götürülür.';
    autoSection.appendChild(hint);
    autoSection.appendChild(button('Analizdən yenidən qur', 'small-button', () => {
      if (!api.state.analysis) { hint.textContent = 'Analiz nəticəsi yoxdur — əvvəlcə datanı analiz edin.'; return; }
      Object.assign(parameters, { name: model.building.name, city: model.building.city, totalArea: model.building.totalArea, floorHeight: model.building.floorHeight });
      setModel(buildModelFromAnalysis(api.state.analysis, parameters, api.state.categories));
    }));
    body.appendChild(autoSection);

    const floorsSection = section('Mərtəbələr', button('+ Mərtəbə', 'small-button', addFloor));
    for (let floorIndex = model.floors.length - 1; floorIndex >= 0; floorIndex -= 1) {
      const floor = model.floors[floorIndex];
      const item = document.createElement('div');
      item.className = 'room-row';
      item.innerHTML = '<span class="grow"></span><span class="muted"></span>';
      item.querySelector('.grow').textContent = floor.name;
      item.querySelector('.muted').textContent = floor.rooms.length + ' otaq';
      item.appendChild(button('▲', 'small-button', (event) => { event.stopPropagation(); moveFloor(floorIndex, 1); }));
      item.appendChild(button('▼', 'small-button', (event) => { event.stopPropagation(); moveFloor(floorIndex, -1); }));
      item.addEventListener('click', () => selectFloorFromEditor(floorIndex));
      floorsSection.appendChild(item);
    }
    body.appendChild(floorsSection);

    const typesSection = section('Otaq tipləri', button('+ Tip', 'small-button', () => { model.roomTypes.push({ id: createId('type'), name: 'Yeni tip', color: '#7c8796', intensityKwhPerSquareMeter: 50 }); commit(); }));
    for (const roomType of model.roomTypes) {
      const typeRow = document.createElement('div');
      typeRow.className = 'type-row';
      const colorInput = input('color', roomType.color, (value) => { roomType.color = value; commit(); });
      const intensity = input('number', roomType.intensityKwhPerSquareMeter, (value) => { roomType.intensityKwhPerSquareMeter = value; commit(); }, { min: 0, title: 'Standart intensivlik, kVt·saat/m² il' });
      typeRow.append(colorInput, input('text', roomType.name, (value) => { roomType.name = value; commit(); }), intensity, button('✕', 'small-button danger', () => deleteRoomType(roomType.id)));
      typesSection.appendChild(typeRow);
    }
    body.appendChild(typesSection);

    const modelSection = section('Model');
    const buttons = document.createElement('div');
    buttons.className = 'button-row';
    buttons.append(button('JSON import / export', 'small-button', openJson), button('Nümunə modelə qaytar', 'small-button danger', () => setModel(createSampleModel())));
    modelSection.appendChild(buttons);
    body.appendChild(modelSection);
  }

  function selectFloorFromEditor(floorIndex) {
    if (api.core && api.core.isActive()) { api.core.select('floor', api.state.model.floors[floorIndex].id, { focus: true }); return; }
    api.state.selectedFloorIndex = floorIndex;
    api.state.selectedRoomId = null;
    api.setViewMode('floor');
    api.renderDetailPanel();
  }
  function moveFloor(floorIndex, direction) {
    const floors = api.state.model.floors;
    const target = floorIndex + direction;
    if (target < 0 || target >= floors.length) { return; }
    [floors[floorIndex], floors[target]] = [floors[target], floors[floorIndex]];
    commit();
  }
  function addFloor() {
    const floors = api.state.model.floors;
    const roofIndex = floors.findIndex((floor) => floor.kind === 'roof');
    const officeNumber = floors.filter((floor) => floor.kind === 'office').length + 2;
    const newFloor = { id: createId('floor'), name: officeNumber + '-ci mərtəbə', shortName: String(officeNumber), kind: 'office', rooms: [createRoom('Açıq ofis', 'open-office', 900, 60), createRoom('Kabinetlər', 'cabinet', 300, 8), createRoom('Dəhliz / WC', 'corridor', 250, 0)] };
    if (roofIndex >= 0) { floors.splice(roofIndex, 0, newFloor); } else { floors.push(newFloor); }
    commit();
  }
  function deleteRoomType(typeId) {
    const model = api.state.model;
    const fallback = model.roomTypes.find((type) => type.id !== typeId);
    if (!fallback) { return; }
    for (const floor of model.floors) { for (const room of floor.rooms) { if (room.typeId === typeId) { room.typeId = fallback.id; } } }
    model.roomTypes = model.roomTypes.filter((type) => type.id !== typeId);
    commit();
  }

  /* ---------- Mərtəbə paneli (sağ) ---------- */
  function renderFloorEditor(container, floor, floorIndex) {
    container.appendChild(field('Ad', input('text', floor.name, (value) => { floor.name = value; commit(); })));
    container.appendChild(row(
      field('Qısa ad (düymə)', input('text', floor.shortName || '', (value) => { floor.shortName = value.slice(0, 3); commit(); })),
      field('Növ', select([{ value: 'basement', label: 'Zirzəmi (daş sokl)' }, { value: 'ground', label: 'Giriş mərtəbəsi' }, { value: 'office', label: 'Ofis (şüşə fasad)' }, { value: 'roof', label: 'Dam (texniki)' }, { value: 'parking', label: 'Yeraltı parkinq' }], floor.kind, (value) => { floor.kind = value; if (value === 'parking') { floor.underground = true; } commit(); }))));
    if (api.buildingTools) {
      const planRow = document.createElement('div');
      planRow.className = 'button-row';
      const levelText = document.createElement('p');
      levelText.className = 'panel-hint';
      levelText.style.margin = '4px 0';
      levelText.textContent = (floor.underground ? 'Yeraltı mərtəbə · səviyyə ' + floor.level : 'Səviyyə ' + floor.level) + (floor.plan ? ' · plan redaktə olunur (' + floor.plan.walls.length + ' divar, ' + (floor.plan.openings || []).length + ' açırım)' : ' · otaqlar avtomatik düzülür');
      container.appendChild(levelText);
      if (floor.plan) { planRow.append(button('Avtomatik düzülüşə qaytar', 'small-button', () => api.buildingTools.unfreezeFloor(floor))); }
      else { planRow.append(button('Planı redaktəyə aç (divar, qapı, otaq)', 'small-button', () => api.buildingTools.freezeFloor(floor))); }
      container.appendChild(planRow);
    }
    const area = floor.rooms.reduce((sum, room) => sum + (Number(room.area) || 0), 0);
    const energy = floor.rooms.reduce((sum, room) => sum + (Number(room.energyKwhPerYear) || 0), 0);
    const stats = document.createElement('p');
    stats.className = 'panel-hint';
    stats.style.margin = '4px 0 8px';
    stats.textContent = `${floor.rooms.length} otaq · ${formatNumber(area)} m² · ${formatNumber(energy)} kVt·saat/il`;
    container.appendChild(stats);
    const actions = document.createElement('div');
    actions.className = 'button-row';
    actions.append(
      button('+ Otaq', 'small-button', () => { const room = createRoom('Yeni otaq', api.state.model.roomTypes[0].id, 120, 6); floor.rooms.push(room); commit(); selectRoomInEditor(room.id); }),
      button('Kopyala', 'small-button', () => {
        const copy = JSON.parse(JSON.stringify(floor));
        copy.id = createId('floor');
        copy.name = floor.name + ' (kopya)';
        for (const room of copy.rooms) { room.id = createId('room'); for (const device of room.devices) { device.id = createId('device'); } }
        api.state.model.floors.splice(floorIndex + 1, 0, copy);
        commit();
      }),
      button('Sil', 'small-button danger', () => {
        api.state.model.floors.splice(floorIndex, 1);
        api.state.selectedFloorIndex = -1;
        api.state.viewMode = 'cutaway';
        commit();
        api.setViewMode('cutaway');
      }));
    container.appendChild(actions);
    const list = document.createElement('div');
    for (const room of floor.rooms) { list.appendChild(api.roomRow(room)); }
    container.appendChild(list);
  }

  /* ---------- Otaq redaktəsi (sağ panelin içində) ---------- */
  function renderRoomEditor(container, floor, room) {
    const model = api.state.model;
    container.appendChild(field('Ad', input('text', room.name, (value) => { room.name = value; commit(); })));
    container.appendChild(row(
      field('Tip', select(model.roomTypes.map((type) => ({ value: type.id, label: type.name })), room.typeId, (value) => { room.typeId = value; commit(); })),
      field('3D vizual', select(VISUAL_STYLES, room.visualStyle || 'auto', (value) => { room.visualStyle = value; commit(); }))));
    container.appendChild(row(
      field('Sahə, m²', input('number', room.area, (value) => { room.area = Math.max(8, value); commit(); }, { min: 8 })),
      field('İnsan sayı', input('number', room.people, (value) => { room.people = Math.max(0, value); commit(); }, { min: 0 }))));
    container.appendChild(field('İllik enerji, kVt·saat', input('number', room.energyKwhPerYear, (value) => { room.energyKwhPerYear = Math.max(0, value); commit(); }, { min: 0 })));
    container.appendChild(row(
      field('Tutum, nəfər', input('number', room.capacity ?? '', (value) => { room.capacity = Math.max(0, value); commit(); }, { min: 0, placeholder: 'insan sayı' })),
      field('İş saatları', input('text', room.workHours ? room.workHours.start + '–' + room.workHours.end : '', (value) => {
        const match = String(value).match(/(\d{1,2})\D+(\d{1,2})/);
        room.workHours = match ? { start: Math.min(23, Number(match[1])), end: Math.min(24, Number(match[2])) } : undefined;
        commit();
      }, { placeholder: 'məs. 9–18' }))));
    const peopleNote = document.createElement('p');
    peopleNote.className = 'panel-hint';
    peopleNote.style.margin = '0 0 6px';
    peopleNote.textContent = 'Datada insan sayı varsa, binadakı ümumi say datadan gəlir; tutum və iş saatları yalnız insanların otaqlara paylanmasını dəyişir.';
    container.appendChild(peopleNote);
    const table = document.createElement('table');
    table.className = 'device-table';
    table.innerHTML = '<thead><tr><th>Cihaz</th><th style="width:64px">kVt</th><th style="width:60px">saat/gün</th><th style="width:28px"></th></tr></thead>';
    const tableBody = document.createElement('tbody');
    const catalogIndex = api.equipment ? api.equipment.index : new Map();
    const computed = api.equipment ? api.equipment.computed : null;
    for (const device of room.devices) {
      const tableRow = document.createElement('tr');
      const item = device.catalogId ? catalogIndex.get(device.catalogId) : null;
      if (item) {
        /* Kataloq cihazı: güc kataloqdan (yalnız oxunur), seçmək üçün klik */
        const nameCell = document.createElement('button');
        nameCell.type = 'button';
        nameCell.className = 'device-link';
        nameCell.textContent = item.name + (Number(device.quantity) > 1 ? ' × ' + device.quantity : '') + (device.estimated ? ' · təxmini' : '');
        nameCell.addEventListener('click', () => { if (api.core && api.core.isActive()) { api.core.select('device', device.id); } });
        const powerCell = document.createElement('span');
        powerCell.className = 'device-readonly';
        powerCell.textContent = formatNumber(item.ratedPowerW * (Number(device.quantity) || 1) / 1000, 1);
        const scheduleCell = document.createElement('span');
        scheduleCell.className = 'device-readonly';
        scheduleCell.textContent = 'kataloq';
        const cells = [nameCell, powerCell, scheduleCell, button('✕', 'small-button danger', () => { room.devices = room.devices.filter((other) => other.id !== device.id); commit(); })];
        for (const cell of cells) { const tableCell = document.createElement('td'); tableCell.appendChild(cell); tableRow.appendChild(tableCell); }
        tableBody.appendChild(tableRow);
        continue;
      }
      const cells = [
        input('text', device.name, (value) => { device.name = value; commit(); }),
        input('number', device.powerKw, (value) => { device.powerKw = Math.max(0, value); commit(); }, { min: 0, step: 0.1 }),
        input('number', device.hoursPerDay, (value) => { device.hoursPerDay = Math.min(24, Math.max(0, value)); commit(); }, { min: 0, max: 24, step: 0.5 }),
        button('✕', 'small-button danger', () => { room.devices = room.devices.filter((item) => item.id !== device.id); commit(); })
      ];
      for (const cell of cells) { const tableCell = document.createElement('td'); tableCell.appendChild(cell); tableRow.appendChild(tableCell); }
      tableBody.appendChild(tableRow);
    }
    table.appendChild(tableBody);
    container.appendChild(table);
    const legacyEstimate = room.devices.filter((device) => !device.catalogId).reduce((sum, device) => sum + (Number(device.powerKw) || 0) * (Number(device.hoursPerDay) || 0) * 250, 0);
    const catalogEstimate = computed ? computed.loads.reduce((sum, load, loadIndex) => sum + (load.scope.roomId === room.id && load.device.catalogId ? (computed.annual[loadIndex] || 0) : 0), 0) : 0;
    const estimate = legacyEstimate + catalogEstimate;
    const note = document.createElement('p');
    note.className = 'panel-hint';
    note.style.margin = '6px 0';
    note.textContent = `Cihazlardan təxmin: ${formatNumber(estimate)} kVt·saat/il (kataloq cihazları — datadakı insan sayı, temperatur və günəşə görə; köhnə cihazlar — güc × saat/gün × 250 iş günü). İnsan sayı masa və stulların sayını dəyişir.`;
    container.appendChild(note);
    const actions = document.createElement('div');
    actions.className = 'button-row';
    actions.append(
      button('+ Cihaz', 'small-button', () => { room.devices.push(createDevice('Yeni cihaz', 1, 8)); commit(); }),
      button('Enerjini cihazlardan hesabla', 'small-button', () => { room.energyKwhPerYear = Math.round(estimate); commit(); }),
      button('Otağı kopyala', 'small-button', () => {
        const copy = JSON.parse(JSON.stringify(room));
        copy.id = createId('room');
        copy.name = room.name + ' (kopya)';
        copy.findingIds = [];
        for (const device of copy.devices) { device.id = createId('device'); }
        floor.rooms.push(copy);
        commit();
        selectRoomInEditor(copy.id);
      }),
      button('Otağı sil', 'small-button danger', () => {
        floor.rooms = floor.rooms.filter((item) => item.id !== room.id);
        api.state.selectedRoomId = null;
        commit();
      }));
    container.appendChild(actions);
  }

  /* ---------- JSON import / export ---------- */
  const jsonModal = $('#json-modal');
  const jsonText = $('#json-textarea');
  const jsonStatus = $('#json-status');
  function openJson() {
    jsonText.value = JSON.stringify(api.state.model, null, 2);
    jsonStatus.textContent = 'Modeli kopyalayın, fayl kimi yükləyin və ya dəyişib "Tətbiq et" düyməsini basın.';
    jsonModal.hidden = false;
  }
  $('#json-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(jsonText.value); jsonStatus.textContent = 'Kopyalandı.'; }
    catch (error) { jsonText.select(); jsonStatus.textContent = 'Avtomatik kopyalama alınmadı: mətn seçildi, Ctrl+C basın.'; }
  });
  $('#json-download').addEventListener('click', () => {
    const blob = new Blob([jsonText.value], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = (api.state.model.building.name || 'bina').replace(/\s+/g, '_') + '_model.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
    jsonStatus.textContent = 'Fayl yükləndi.';
  });
  $('#json-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) { return; }
    jsonText.value = await file.text();
    jsonStatus.textContent = 'Fayl oxundu. Yoxlayıb "Tətbiq et" basın.';
  });
  $('#json-apply').addEventListener('click', () => {
    try {
      const parsed = JSON.parse(jsonText.value);
      if (!isValidModel(parsed)) { jsonStatus.textContent = 'Xəta: building, roomTypes və floors sahələri olmalıdır.'; return; }
      setModel(normalizeModel(parsed));
      jsonModal.hidden = true;
    } catch (error) { jsonStatus.textContent = 'JSON xətası: ' + error.message; }
  });

  function open() { if (api.core) { api.core.setMode('edit'); } }
  function close() { if (api.core) { api.core.setMode('view'); } }
  return { render: () => { if (api.core) { api.core.renderProps(); } }, renderBuildingEditor, renderRoomEditor, renderFloorEditor, toggle: () => (api.core && api.core.isActive() ? close() : open()), close, openJson };
}
