/* Bina modeli: nümunə model, yaddaş (localStorage) və analiz nəticəsindən avtomatik qurulma.
   Model sadə JSON-dur: { building, roomTypes, floors[{ id, name, kind, level, rooms[] }], site, electrical, annexes, dimensions } — JSON import/export edilir.
   v4: köhnə (v2/v3) açarlar olduğu kimi qalır, yeni sahələr normalizeModel-də əlavə olunur — köhnə JSON da açılır. */
import { createDefaultSiteObjects, createSparseGreenery, GREENERY_TYPES, SITE_GREENERY_VERSION } from './site-types.js';

export const MODEL_VERSION = 4;
export const STORAGE_KEY = 'theta-building-model-v4';
export const LEGACY_STORAGE_KEYS = ['theta-building-model-v3'];
/* Defolt yer: Bakı (günəş mövqeyi üçün). Azərbaycanda 2016-dan yay vaxtı yoxdur — UTC+4 sabitdir. */
export const DEFAULT_LOCATION = { name: 'Bakı', latitude: 40.4093, longitude: 49.8671, utcOffsetHours: 4 };
export const ANALYSIS_STORAGE_KEY = 'theta-analysis-context-v3';

/* ---------- W1-5: 12 mərtəbəli layout modeli (schemas/building_layout.schema.json 0.1.0) ----------
   Defolt: data/building_layout.json (Kananın K-W1 faylı; o hazır olana qədər sintetik v0, "fərz edilib").
   ?layout=legacy — köhnə 9 səviyyəli model (Mahammad 12 mərtəbəni qəbul edənə qədər ehtiyat). */
export const LAYOUT_MODE = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('layout') === 'legacy' ? 'legacy' : 'layout';
let buildingLayout = null;
export async function loadBuildingLayout() {
  if (LAYOUT_MODE === 'legacy') { return null; }
  try {
    const response = await fetch(new URL('./data/building_layout.json', import.meta.url));
    if (response.ok) { buildingLayout = await response.json(); }
  } catch (error) { buildingLayout = null; }
  return buildingLayout;
}
export function currentBuildingLayout() { return buildingLayout; }

export const ROOM_TYPES = [
  { id: 'open-office', name: 'Açıq ofis', color: '#4c8dff', intensityKwhPerSquareMeter: 60 },
  { id: 'cabinet', name: 'Kabinet', color: '#9b87f5', intensityKwhPerSquareMeter: 55 },
  { id: 'meeting', name: 'İclas otağı', color: '#1fb5a0', intensityKwhPerSquareMeter: 45 },
  { id: 'lobby', name: 'Lobbi / qəbul', color: '#e0a526', intensityKwhPerSquareMeter: 40 },
  { id: 'canteen', name: 'Yeməkxana', color: '#ee7b3a', intensityKwhPerSquareMeter: 90 },
  { id: 'server', name: 'Server otağı', color: '#e45b6a', intensityKwhPerSquareMeter: 900 },
  { id: 'technical', name: 'Texniki otaq', color: '#3dbb5c', intensityKwhPerSquareMeter: 250 },
  { id: 'security', name: 'Mühafizə', color: '#e3609b', intensityKwhPerSquareMeter: 70 },
  { id: 'corridor', name: 'Dəhliz / WC', color: '#7b8494', intensityKwhPerSquareMeter: 20 },
  /* Parkinqin enerjisi cihazlardan (işıq, ventilyasiya) hesablanır — standart intensivlik qoyulmur */
  { id: 'parking', name: 'Yeraltı parkinq', color: '#8a8f99', intensityKwhPerSquareMeter: 0 }
];

/* Otaqdakı mebel/avadanlıq vizualı. "auto" = ad və tipə görə avtomatik */
export const VISUAL_STYLES = [
  { value: 'auto', label: 'Avtomatik' },
  { value: 'office', label: 'Açıq ofis (masalar)' },
  { value: 'cabinet', label: 'Kabinet' },
  { value: 'meeting', label: 'İclas masası' },
  { value: 'canteen', label: 'Yeməkxana' },
  { value: 'lobby', label: 'Lobbi / qəbul' },
  { value: 'server', label: 'Server rəfləri' },
  { value: 'chiller', label: 'Çiller qurğuları' },
  { value: 'ahu', label: 'AHU və hava kanalları' },
  { value: 'boiler', label: 'Qazanxana və borular' },
  { value: 'electrical', label: 'Elektrik şkafları' },
  { value: 'storage', label: 'Anbar rəfləri' },
  { value: 'security', label: 'Mühafizə postu' },
  { value: 'parking', label: 'Yeraltı parkinq' },
  { value: 'none', label: 'Boş' }
];

/* Anomaliya kateqoriyası → binada zona */
export const ZONE_BY_CATEGORY = {
  cooling: { floorKind: 'roof', roomKey: 'chiller', name: 'Çiller / VRF qurğuları', typeId: 'technical', visualStyle: 'chiller', hoursPerDay: 10, effect: 'cooling' },
  ventilation: { floorKind: 'roof', roomKey: 'ahu', name: 'AHU ventilyasiya', typeId: 'technical', visualStyle: 'ahu', hoursPerDay: 12, effect: 'air' },
  heating_central: { floorKind: 'basement', roomKey: 'boiler', name: 'Qazanxana və nasoslar', typeId: 'technical', visualStyle: 'boiler', hoursPerDay: 24, effect: 'heating' },
  constant_load: { floorKind: 'basement', roomKey: 'server', name: 'Server otağı', typeId: 'server', visualStyle: 'server', hoursPerDay: 24, effect: 'heating' },
  idle_equipment: { floorKind: 'basement', roomKey: 'electrical', name: 'Elektrik paylayıcı', typeId: 'technical', visualStyle: 'electrical', hoursPerDay: 24, effect: 'none' },
  unknown: { floorKind: 'basement', roomKey: 'electrical', name: 'Elektrik paylayıcı', typeId: 'technical', visualStyle: 'electrical', hoursPerDay: 24, effect: 'none' },
  after_hours: { floorKind: 'office', roomKey: 'open-office', name: 'Açıq ofis', typeId: 'open-office', visualStyle: 'office', hoursPerDay: 11, effect: 'light' },
  heating_individual: { floorKind: 'office', roomKey: 'cabinets', name: 'Kabinetlər', typeId: 'cabinet', visualStyle: 'cabinet', hoursPerDay: 8, effect: 'heating' }
};

let idCounter = 0;
export function createId(prefix) {
  idCounter += 1;
  return prefix + '-' + Date.now().toString(36) + '-' + idCounter;
}

function findType(typeId) { return ROOM_TYPES.find((type) => type.id === typeId) || ROOM_TYPES[0]; }

export function createRoom(name, typeId, area, people, extra = {}) {
  return {
    id: createId('room'), name, typeId, area: Math.max(8, Math.round(area)), people: Math.max(0, Math.round(people || 0)),
    energyKwhPerYear: Math.round(area * findType(typeId).intensityKwhPerSquareMeter),
    visualStyle: 'auto', zoneKey: '', devices: [], findingIds: [], anomalyKwh: 0, ...extra
  };
}
export function createDevice(name, powerKw, hoursPerDay) {
  return { id: createId('device'), name, powerKw, hoursPerDay };
}

/* ---------- Nümunə model (analiz olmadan açıldıqda) ---------- */
export function createSampleModel() {
  if (buildingLayout) { return buildModelFromLayout(buildingLayout, null); }
  return createLegacySampleModel();
}
function createLegacySampleModel() {
  const floors = [];
  floors.push({ id: createId('floor'), name: 'Zirzəmi', shortName: 'Z', kind: 'basement', rooms: [
    createRoom('Qazanxana və nasoslar', 'technical', 420, 1, { zoneKey: 'boiler', visualStyle: 'boiler', devices: [createDevice('Dövriyyə nasosları', 15, 14), createDevice('Qazan idarəetməsi', 2, 24)] }),
    createRoom('Server otağı', 'server', 200, 0, { zoneKey: 'server', visualStyle: 'server', devices: [createDevice('Dəqiq kondisionerlər', 18, 24), createDevice('Server rəfləri', 25, 24)] }),
    createRoom('Elektrik paylayıcı', 'technical', 180, 0, { zoneKey: 'electrical', visualStyle: 'electrical', devices: [createDevice('Transformator itkisi', 3, 24)] }),
    createRoom('Anbar', 'corridor', 700, 0, { visualStyle: 'storage', devices: [createDevice('İşıqlandırma', 3, 4)] }),
    createRoom('Dəhliz', 'corridor', 460, 0)
  ] });
  floors.push({ id: createId('floor'), name: '1-ci mərtəbə', shortName: '1', kind: 'ground', rooms: [
    createRoom('Lobbi', 'lobby', 520, 20, { devices: [createDevice('İşıqlandırma', 6, 14)] }),
    createRoom('Mühafizə postu', 'security', 90, 3, { devices: [createDevice('Kamera sistemi', 2, 24)] }),
    createRoom('Yeməkxana', 'canteen', 620, 120, { devices: [createDevice('Mətbəx avadanlığı', 30, 6)] }),
    createRoom('Konfrans zalı', 'meeting', 400, 40, { devices: [createDevice('Proyektor və səs', 3, 4)] }),
    createRoom('Dəhliz / WC', 'corridor', 330, 0)
  ] });
  for (let floorNumber = 2; floorNumber <= 7; floorNumber += 1) {
    floors.push({ id: createId('floor'), name: floorNumber + '-ci mərtəbə', shortName: String(floorNumber), kind: 'office', rooms: [
      createRoom('Açıq ofis A', 'open-office', 700, 60, { zoneKey: 'open-office', devices: [createDevice('Kompüterlər', 18, 10), createDevice('İşıqlandırma', 7, 11)] }),
      createRoom('Açıq ofis B', 'open-office', 520, 44, { zoneKey: 'open-office', devices: [createDevice('Kompüterlər', 14, 10)] }),
      createRoom('Kabinetlər', 'cabinet', 360, 8, { zoneKey: 'cabinets', devices: [createDevice('Fərdi qızdırıcılar', 2, 6)] }),
      createRoom('İclas otağı', 'meeting', 140, 12),
      createRoom('Dəhliz / WC', 'corridor', 240, 0)
    ] });
  }
  floors.push({ id: createId('floor'), name: 'Dam (texniki)', shortName: 'D', kind: 'roof', rooms: [
    createRoom('Çiller / VRF qurğuları', 'technical', 620, 0, { zoneKey: 'chiller', visualStyle: 'chiller', devices: [createDevice('Çiller', 280, 10)] }),
    createRoom('AHU ventilyasiya', 'technical', 480, 0, { zoneKey: 'ahu', visualStyle: 'ahu', devices: [createDevice('AHU fanları', 60, 12)] }),
    createRoom('Açıq dam', 'corridor', 900, 0, { visualStyle: 'none' })
  ] });
  return normalizeModel({
    version: MODEL_VERSION, source: 'sample',
    building: { name: 'Demo bina', city: 'Bakı', totalArea: 18600, footprintWidth: 62, footprintDepth: 36, floorHeight: 4 },
    roomTypes: ROOM_TYPES.map((type) => ({ ...type })),
    floors
  });
}

export function isValidModel(candidate) {
  return Boolean(candidate && candidate.building && Array.isArray(candidate.floors) && Array.isArray(candidate.roomTypes));
}

export function modelDimensions(building) {
  return {
    width: Math.max(Number(building.footprintWidth) || 60, 16),
    depth: Math.max(Number(building.footprintDepth) || 36, 12),
    floorHeight: Math.max(Number(building.floorHeight) || 4, 3)
  };
}

/* Yeraltı mərtəbələr massivin əvvəlindədir (−3, −2, −1), sonra yerüstü (0, 1, 2…). Səviyyə massivdəki yerdən hesablanır. */
export function assignFloorLevels(floors) {
  floors.sort((first, second) => (first.underground ? 0 : 1) - (second.underground ? 0 : 1));
  const undergroundCount = floors.filter((floor) => floor.underground).length;
  floors.forEach((floor, floorIndex) => { floor.level = floorIndex - undergroundCount; });
  return undergroundCount;
}

/* Köhnə (v2/v3) modellərin uyğunlaşdırılması: findings → findingIds, normal → office, v4 sahələri */
export function normalizeModel(model) {
  model.floors.forEach((floor, floorIndex) => {
    if (!floor.id) { floor.id = createId('floor'); }
    if (!floor.kind || floor.kind === 'normal') { floor.kind = floorIndex === 1 ? 'ground' : 'office'; }
    if (floor.kind === 'parking') { floor.underground = true; }
    if (!floor.shortName) { floor.shortName = floor.kind === 'basement' ? 'Z' : floor.kind === 'roof' ? 'D' : String(floorIndex); }
    floor.rooms = floor.rooms || [];
    for (const room of floor.rooms) {
      if (!room.id) { room.id = createId('room'); }
      if (!Array.isArray(room.findingIds)) { room.findingIds = (room.findings || []).map((finding) => finding.identifier).filter(Boolean); }
      delete room.findings;
      room.devices = room.devices || [];
      for (const device of room.devices) { if (!device.id) { device.id = createId('device'); } }
    }
  });
  assignFloorLevels(model.floors);
  /* Fasad işıqları: perimetr boyu hər 12 m-dən bir LED projektor (say təxminidir, redaktə olunur) */
  model.building.facadeLights = { enabled: true, spacing: 12, catalogId: 'facade-flood', ...(model.building.facadeLights || {}) };
  model.building.entrance = { x: 0, width: 12, canopy: true, canopyDepth: 6, stairs: true, ramp: true, airCurtain: true, doors: 4, ...(model.building.entrance || {}) };
  model.building.elevators = { count: 2, powerKw: 15, hoursPerDay: 8, powerSource: 'building', x: 0, z: 0, lobbyDepth: 5, ...(model.building.elevators || {}) };
  if (!model.roomTypes.some((type) => type.id === 'parking')) { model.roomTypes.push({ ...ROOM_TYPES.find((type) => type.id === 'parking') }); }
  model.site = model.site || {};
  model.site.location = { ...DEFAULT_LOCATION, ...(model.site.location || {}) };
  if (!Array.isArray(model.site.objects)) { model.site.objects = createDefaultSiteObjects(modelDimensions(model.building), createId); }
  /* Bir dəfəlik köçürmə: köhnə sıx yaşıllıq (120 ağac + 40 kol) seyrək dəstlə əvəz olunur; digər ərazi obyektlərinə toxunulmur */
  if ((model.site.greeneryVersion || 1) < SITE_GREENERY_VERSION) {
    const greeneryCount = model.site.objects.filter((object) => GREENERY_TYPES.has(object.type)).length;
    if (greeneryCount > 40) {
      model.site.objects = model.site.objects.filter((object) => !GREENERY_TYPES.has(object.type)).concat(createSparseGreenery(modelDimensions(model.building), createId));
    }
    model.site.greeneryVersion = SITE_GREENERY_VERSION;
  }
  model.electrical = model.electrical || {};
  for (const key of ['panels', 'circuits', 'outlets', 'switches']) { if (!Array.isArray(model.electrical[key])) { model.electrical[key] = []; } }
  /* Sərbəst sınaq modeli ilk açılışdan elektrik skeleti ilə gəlir. Hər mərtəbədə
     bir panel və otaq xətti yaradılır, köhnə saxlanmış nümunələr də avtomatik tamamlanır. */
  if (model.electrical.panels.length === 0 && model.electrical.outlets.length === 0) {
    const footprint = modelDimensions(model.building);
    model.floors.forEach((floor, floorIndex) => {
      /* Layout modelində otaq çoxdur (~10): rozetkalar ızgarası binanın içində qalsın */
      const columns = model.layoutId ? 4 : 3;
      const rows = Math.max(1, Math.ceil(floor.rooms.length / columns));
      const gridPosition = (roomIndex) => model.layoutId
        ? { x: Math.round((-footprint.width / 2 + footprint.width * ((roomIndex % columns) + 0.5) / columns) * 10) / 10, z: Math.round((-footprint.depth / 2 + 2 + (footprint.depth - 4) * (Math.floor(roomIndex / columns) + 0.5) / rows) * 10) / 10 }
        : { x: -15 + (roomIndex % 3) * 12, z: -8 + Math.floor(roomIndex / 3) * 12 };
      const panelPosition = model.layoutId ? { x: -footprint.width / 2 + 1.2, z: -footprint.depth / 2 + 1.2 } : { x: -25, z: -12 };
      const panel = { id: createId('panel'), name: floor.shortName + ' əsas elektrik paneli', floorId: floor.id, ratedAmps: floor.kind === 'roof' || floor.kind === 'basement' ? 160 : 63, phases: 3, position: panelPosition, rotation: 0 };
      model.electrical.panels.push(panel);
      floor.rooms.forEach((room, roomIndex) => {
        const position = gridPosition(roomIndex);
        const circuit = { id: createId('circuit'), name: room.name + ' · QF' + (roomIndex + 1), floorId: floor.id, panelId: panel.id, ratedAmps: 16, voltage: 230, cable: '3×2.5 mm²', route: [] };
        model.electrical.circuits.push(circuit);
        const outlet = { id: createId('outlet'), name: room.name + ' rozetkası', kind: 'socket', floorId: floor.id, ratedAmps: 16, parentId: panel.id, circuitId: circuit.id, position, rotation: 0 };
        model.electrical.outlets.push(outlet);
        const roomSwitch = { id: createId('switch'), name: room.name + ' işıq açarı', floorId: floor.id, circuitId: circuit.id, position: { x: position.x + 0.7, z: position.z }, rotation: 0, controlledDeviceIds: [] };
        model.electrical.switches.push(roomSwitch);
        (room.devices || []).forEach((device) => {
          if (!device.outletId) { device.outletId = outlet.id; }
          device.circuitId = device.circuitId || circuit.id;
          if (device.catalogId && /light|led|lamp|facade/i.test(device.catalogId)) { device.switchId = roomSwitch.id; roomSwitch.controlledDeviceIds.push(device.id); }
        });
      });
    });
  }
  /* Köhnə saxlanmış nümunələri yeni sxemə keçir: hər rozetka üçün avtomat, hər otaq üçün açar. */
  if (model.electrical.circuits.length === 0) {
    for (const outlet of model.electrical.outlets) {
      const circuit = { id: createId('circuit'), name: outlet.name + ' · QF', floorId: outlet.floorId, panelId: outlet.parentId, ratedAmps: Math.min(32, Number(outlet.ratedAmps) || 16), voltage: 230, cable: '3×2.5 mm²', route: [] };
      model.electrical.circuits.push(circuit); outlet.circuitId = circuit.id;
      model.floors.forEach((floor) => floor.rooms.forEach((room) => (room.devices || []).forEach((device) => { if (device.outletId === outlet.id) { device.circuitId = circuit.id; } })));
    }
  }
  if (model.electrical.switches.length === 0) {
    for (const floor of model.floors) {
      floor.rooms.forEach((room, roomIndex) => {
        const outlet = model.electrical.outlets.find((item) => item.floorId === floor.id && (room.devices || []).some((device) => device.outletId === item.id));
        const position = outlet && outlet.position ? { x: outlet.position.x + 0.7, z: outlet.position.z } : { x: roomIndex * 2, z: 0 };
        const wallSwitch = { id: createId('switch'), name: room.name + ' işıq açarı', floorId: floor.id, circuitId: outlet ? outlet.circuitId : null, position, rotation: 0, controlledDeviceIds: [] };
        model.electrical.switches.push(wallSwitch);
        for (const device of room.devices || []) { if (device.catalogId && /light|led|lamp|facade/i.test(device.catalogId)) { device.switchId = wallSwitch.id; wallSwitch.controlledDeviceIds.push(device.id); } }
      });
    }
  }
  if (!Array.isArray(model.annexes)) { model.annexes = []; }
  if (!Array.isArray(model.dimensions)) { model.dimensions = []; }
  model.version = MODEL_VERSION;
  return model;
}

export function loadStoredModel() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || LEGACY_STORAGE_KEYS.map((key) => localStorage.getItem(key)).find(Boolean);
    if (saved) {
      const parsed = JSON.parse(saved);
      /* Saxlanmış model cari rejimə (layout / legacy) və layout versiyasına uyğun deyilsə, yenidən qurulur */
      const expectedLayoutId = buildingLayout ? buildingLayout.layout_id : null;
      if (isValidModel(parsed) && (parsed.layoutId || null) === expectedLayoutId) { return normalizeModel(parsed); }
    }
  } catch (error) { /* yaddaş əlçatan deyil */ }
  return null;
}
export function saveModel(model) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(model)); } catch (error) { /* keç */ }
}

/* ---------- Analiz nəticəsindən avtomatik qurulma ---------- */
function normalizeText(text) { return String(text || '').toLocaleLowerCase('az').normalize('NFKD').replace(/̇/g, ''); }

function matchEquipmentGroup(category, categories, equipment) {
  const keywords = ((categories && categories[category] && categories[category].keywords) || []).map(normalizeText).filter(Boolean);
  return equipment.find((group) => keywords.some((keyword) => normalizeText(group.group_name).includes(keyword))) || null;
}

export function defaultBuildingParameters() {
  return { name: 'Demo bina', city: 'Bakı', totalArea: 18600, officeFloors: 6, floorHeight: 4 };
}

/* Analiz nəticəsindən 3D üçün yığcam kontekst (tapıntılar, gündəlik və saatlıq sıralar) */
export function createAnalysisContext(result) {
  const findings = (result.findings || []).map((finding) => ({
    identifier: finding.identifier, kind: finding.kind, category: finding.category, categoryLabel: finding.category_label,
    startDate: finding.start_date, endDate: finding.end_date, dates: finding.dates || [], segments: finding.segments || [], dayPart: finding.day_part,
    hoursText: finding.hours_text, dayCount: finding.day_count, hourCount: finding.hour_count,
    excessKwh: finding.excess_kwh, actualKwh: finding.actual_kwh, baselineKwh: finding.baseline_kwh, relativeExcess: finding.relative_excess,
    meanPowerKw: finding.mean_excess_power_kw, meanTemperature: finding.mean_temperature, meanOccupancy: finding.mean_occupancy,
    cause: finding.cause, measure: finding.measure, evidence: finding.evidence, confidence: finding.confidence_level,
    savingKwh: finding.annual_saving_kwh, savingAzn: finding.annual_saving_azn, savingCo2Tonnes: finding.annual_saving_co2_tonnes ?? null, uncertaintyKwh95: finding.uncertainty_kwh_95 ?? null, equipmentGroup: finding.equipment_group,
    savingPer: result.summary && result.summary.saving_basis === 'data dövrü' ? ' (data dövrü üzrə)' : '/il',
    zone: finding.zone, visualStyle: finding.visual_style, mlCheck: finding.ml_check || null,
    raw: finding   // tədbir kartı (action-card.js) analiz nəticəsinin özünü oxuyur
  }));
  const hourly = result.hourly || null;
  return {
    resultId: result.result_id || null, summary: result.summary || {}, machineLearning: result.machine_learning || null, findings,
    daily: result.daily || null,
    hourly: hourly ? {
      timestamp: hourly.timestamp, actual: hourly.actual, prediction: hourly.ml_prediction || hourly.baseline,
      cusum: hourly.ml_cusum || hourly.cusum, alarm: hourly.ml_alarm || hourly.alarm, segment: hourly.segment,
      temperature: hourly.temperature, occupancy: hourly.occupancy
    } : null,
    threshold: (result.settings && result.settings.alert_cusum_threshold) || 10,
    tariff: (result.summary && result.summary.tariff_azn_per_kwh) || 0.125,
    equipment: result.equipment || [],
    allocation: result.allocation || null  // Rufatın R4 paylanması (simulyasiya); yalnız oxunur
  };
}

export function buildModelFromAnalysis(context, parameters, categories) {
  if (buildingLayout) { return buildModelFromLayout(buildingLayout, context); }
  return buildLegacyModelFromAnalysis(context, parameters, categories);
}
function buildLegacyModelFromAnalysis(context, parameters, categories) {
  const officeFloorCount = Math.max(1, Math.min(20, Math.round(parameters.officeFloors || 6)));
  const footprintArea = (parameters.totalArea || 12000) / (officeFloorCount + 2);
  const footprintWidth = Math.round(Math.sqrt(footprintArea * 1.72));
  const footprintDepth = Math.round(footprintArea / footprintWidth);
  const equipment = context.equipment || [];
  const equipmentTotal = equipment.reduce((sum, group) => sum + group.annual_kwh, 0);
  const occupancyValues = ((context.hourly && context.hourly.occupancy) || []).filter((value) => value !== null);
  const peakOccupancy = occupancyValues.length ? Math.max(...occupancyValues) : 600;
  const peoplePerOfficeFloor = peakOccupancy / officeFloorCount;

  /* Hər zona açarı üçün tapıntılar */
  const findingsByZone = {};
  for (const finding of context.findings) {
    const layout = ZONE_BY_CATEGORY[finding.category] || ZONE_BY_CATEGORY.unknown;
    findingsByZone[layout.roomKey] = findingsByZone[layout.roomKey] || { layout, category: finding.category, findings: [] };
    findingsByZone[layout.roomKey].findings.push(finding);
  }
  /* Zona üçün avadanlıq qrupu: ad və cihaz avadanlıq faylından */
  function equipmentFor(category) { return matchEquipmentGroup(category, categories, equipment); }
  function devicesFrom(group, hoursPerDay, fallbackName, fallbackPower) {
    if (group) { return [createDevice(group.group_name, Math.max(1, Math.round(group.annual_kwh / (250 * hoursPerDay))), hoursPerDay)]; }
    return [createDevice(fallbackName, fallbackPower, hoursPerDay)];
  }
  function areaShare(category, minimum, maximum) {
    const group = equipmentFor(category);
    const share = group && equipmentTotal > 0 ? group.annual_kwh / equipmentTotal : 0.12;
    return footprintArea * Math.min(maximum, Math.max(minimum, share * 1.4));
  }
  function zoneRoom(roomKey, category, name, typeId, area, people, visualStyle, perShare) {
    const zone = findingsByZone[roomKey];
    const group = equipmentFor(category);
    const layout = ZONE_BY_CATEGORY[category];
    const created = createRoom(group && perShare === 1 ? group.group_name : name, typeId, area, people, {
      zoneKey: roomKey, visualStyle,
      findingIds: zone ? zone.findings.map((finding) => finding.identifier) : [],
      anomalyKwh: zone ? Math.round(zone.findings.reduce((sum, finding) => sum + finding.excessKwh, 0) * perShare) : 0,
      zoneShare: perShare, equipmentGroup: group ? group.group_name : ''
    });
    created.devices = devicesFrom(group, layout.hoursPerDay, name, 10).map((device) => ({ ...device, powerKw: Math.max(1, Math.round(device.powerKw * perShare)) }));
    if (group) { created.energyKwhPerYear = Math.round(group.annual_kwh * perShare); }
    return created;
  }
  function fillFloor(rooms, fillers) {
    const used = rooms.reduce((sum, item) => sum + item.area, 0);
    let remaining = Math.max(footprintArea - used, footprintArea * 0.08);
    const result = [...rooms];
    fillers.forEach(([name, typeId, fraction, people, extra], index) => {
      const area = index === fillers.length - 1 ? remaining : Math.min(remaining, footprintArea * fraction);
      if (area >= 10) { result.push(createRoom(name, typeId, area, people, extra || {})); remaining -= area; }
    });
    return result;
  }

  const floors = [];
  floors.push({ id: createId('floor'), name: 'Zirzəmi', shortName: 'Z', kind: 'basement', rooms: fillFloor([
    zoneRoom('boiler', 'heating_central', 'Qazanxana və nasoslar', 'technical', areaShare('heating_central', 0.12, 0.3), 1, 'boiler', 1),
    zoneRoom('server', 'constant_load', 'Server otağı', 'server', areaShare('constant_load', 0.08, 0.16), 0, 'server', 1),
    createRoom('Elektrik paylayıcı', 'technical', footprintArea * 0.07, 0, { zoneKey: 'electrical', visualStyle: 'electrical', findingIds: (findingsByZone.electrical || { findings: [] }).findings.map((finding) => finding.identifier) })
  ], [['Anbar', 'corridor', 0.3, 0, { visualStyle: 'storage' }], ['Dəhliz', 'corridor', 1, 0]]) });
  floors.push({ id: createId('floor'), name: '1-ci mərtəbə', shortName: '1', kind: 'ground', rooms: fillFloor([], [
    ['Lobbi', 'lobby', 0.27, 20], ['Yeməkxana', 'canteen', 0.3, Math.round(peakOccupancy * 0.1)], ['Mühafizə postu', 'security', 0.05, 3],
    ['Konfrans zalı', 'meeting', 0.2, 40], ['Dəhliz / WC', 'corridor', 1, 0]]) });
  /* Ofis mərtəbələri: iş vaxtından kənar israf → açıq ofislər, fərdi qızdırıcı → kabinetlər (bütün ofis mərtəbələrinə paylanır) */
  const officeShare = 1 / officeFloorCount;
  for (let floorNumber = 2; floorNumber <= officeFloorCount + 1; floorNumber += 1) {
    floors.push({ id: createId('floor'), name: floorNumber + '-ci mərtəbə', shortName: String(floorNumber), kind: 'office', rooms: fillFloor([
      zoneRoom('open-office', 'after_hours', 'Açıq ofis', 'open-office', footprintArea * 0.42, peoplePerOfficeFloor * 0.75, 'office', officeShare),
      zoneRoom('cabinets', 'heating_individual', 'Kabinetlər', 'cabinet', footprintArea * 0.2, peoplePerOfficeFloor * 0.12, 'cabinet', officeShare)
    ], [['İclas otağı', 'meeting', 0.1, 12], ['Dəhliz / WC', 'corridor', 1, 0]]) });
  }
  floors.push({ id: createId('floor'), name: 'Dam (texniki)', shortName: 'D', kind: 'roof', rooms: fillFloor([
    zoneRoom('chiller', 'cooling', 'Çiller / VRF qurğuları', 'technical', areaShare('cooling', 0.22, 0.36), 0, 'chiller', 1),
    zoneRoom('ahu', 'ventilation', 'AHU ventilyasiya', 'technical', areaShare('ventilation', 0.16, 0.3), 0, 'ahu', 1)
  ], [['Açıq dam', 'corridor', 1, 0, { visualStyle: 'none' }]]) });

  return normalizeModel({
    version: MODEL_VERSION, source: 'analysis',
    building: { name: parameters.name, city: parameters.city, totalArea: parameters.totalArea, footprintWidth, footprintDepth, floorHeight: parameters.floorHeight },
    roomTypes: ROOM_TYPES.map((type) => ({ ...type })),
    floors
  });
}

/* ---------- Layout → model ---------- */
const ROOM_TYPE_BY_LAYOUT_TYPE = {
  office: 'cabinet', open_office: 'open-office', meeting: 'meeting', corridor_core: 'corridor', wc: 'corridor', lift_core: 'corridor',
  kitchen: 'canteen', rest: 'lobby', reception: 'lobby', security: 'security', technical: 'technical', parking: 'parking',
  storage: 'corridor', manager: 'cabinet', secretary: 'cabinet', roof_open: 'corridor'
};
const FLOOR_KIND_BY_ROLE = { basement: 'basement', lobby: 'ground', office: 'office', management: 'office', top_management: 'office', technical: 'office', parking: 'office' };
export const FLOOR_ROLE_NAMES = { basement: 'Zirzəmi', lobby: 'Lobbi və qəbul', office: 'Ofis', management: 'İdarə heyəti', top_management: 'Rəhbərlik' };

/* Layout faylından bina modeli. Analiz konteksti varsa tapıntılar zona açarı ilə otaqlara bağlanır
   (eyni zona bir neçə mərtəbədədirsə, israf otaqlar arasında bərabər paylanır). Elektrik skeleti, işıq
   qrupları, lift bölməsi və açarlar normalizeModel-də bu modeldən yenidən yaradılır. */
export function buildModelFromLayout(layout, context) {
  const findingsByZone = {};
  for (const finding of (context && context.findings) || []) {
    const zone = ZONE_BY_CATEGORY[finding.category] || ZONE_BY_CATEGORY.unknown;
    (findingsByZone[zone.roomKey] = findingsByZone[zone.roomKey] || []).push(finding);
  }
  const roomCountByZone = {};
  for (const room of layout.rooms) { if (room.zone_key) { roomCountByZone[room.zone_key] = (roomCountByZone[room.zone_key] || 0) + 1; } }
  const devicesByRoom = {};
  for (const device of layout.devices) { (devicesByRoom[device.room_id] = devicesByRoom[device.room_id] || []).push(device); }
  const toRoom = (layoutRoom) => {
    const typeId = layoutRoom.zone_key === 'server' ? 'server' : (ROOM_TYPE_BY_LAYOUT_TYPE[layoutRoom.type] || 'corridor');
    const zoneFindings = layoutRoom.zone_key ? findingsByZone[layoutRoom.zone_key] || [] : [];
    const share = layoutRoom.zone_key ? 1 / roomCountByZone[layoutRoom.zone_key] : 1;
    const room = createRoom(layoutRoom.name_az || layoutRoom.display_label, typeId, layoutRoom.area_m2, layoutRoom.headcount_peak || 0, {
      displayLabel: layoutRoom.display_label, layoutRoomId: layoutRoom.room_id, zoneKey: layoutRoom.zone_key || '',
      visualStyle: layoutRoom.visual_style || 'auto', assumed: layoutRoom.assumed === true,
      findingIds: zoneFindings.map((finding) => finding.identifier),
      anomalyKwh: Math.round(zoneFindings.reduce((sum, finding) => sum + (finding.excessKwh || 0), 0) * share), zoneShare: share
    });
    room.area = Math.round(layoutRoom.area_m2 * 10) / 10;
    room.devices = (devicesByRoom[layoutRoom.room_id] || []).map((device) => ({
      id: createId('device'), name: device.name_az, catalogId: device.catalog_id, quantity: device.quantity,
      displayLabel: device.display_label, layoutDeviceId: device.device_id, equipmentGroup: device.equipment_group,
      assumed: device.assumed === true, powerSource: 'building'
    }));
    return room;
  };
  const floors = layout.floors.slice().sort((first, second) => first.floor_number - second.floor_number).map((layoutFloor) => ({
    id: createId('floor'), name: layoutFloor.name_az || ('Mərtəbə ' + layoutFloor.floor_number), shortName: String(layoutFloor.floor_number),
    floorNumber: layoutFloor.floor_number, role: layoutFloor.role, kind: FLOOR_KIND_BY_ROLE[layoutFloor.role] || 'office',
    headcountPeak: layoutFloor.headcount_peak, assumed: layoutFloor.assumed === true,
    rooms: layout.rooms.filter((room) => room.floor === layoutFloor.floor_number).map(toRoom)
  }));
  const roofRooms = layout.rooms.filter((room) => room.floor === 'roof');
  if (roofRooms.length) { floors.push({ id: createId('floor'), name: 'Dam (texniki)', shortName: 'D', floorNumber: null, role: 'roof', kind: 'roof', headcountPeak: 0, rooms: roofRooms.map(toRoom) }); }
  const building = layout.building;
  return normalizeModel({
    version: MODEL_VERSION, source: context ? 'analysis' : 'sample', layoutId: layout.layout_id, layoutSource: layout.source || '',
    building: {
      name: building.name, city: 'Bakı', totalArea: building.total_area_m2, footprintWidth: building.footprint_m.width,
      footprintDepth: building.footprint_m.depth, floorHeight: building.floor_height_m, assumed: building.assumed === true,
      elevators: { count: building.lift_count || 2 }
    },
    roomTypes: ROOM_TYPES.map((type) => ({ ...type })),
    floors
  });
}
