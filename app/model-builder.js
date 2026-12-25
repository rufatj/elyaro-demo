/* Analiz nəticəsindən 3D bina modeli: hər anomaliya kateqoriyası üçün uyğun zonada otaq yaradılır.
   Otaq sahəsi avadanlıq qrupunun enerji payına, anomaliya səviyyəsi (qırmızı parıltı) israfın orta gücünə görədir.
   Mərtəbə planı şərtidir (real plan verilməyib); bütün dəyərlər 3D redaktorda dəyişdirilə bilər. */

export function defaultBuildingParameters() {
  return { name: 'Demo bina', city: 'Bakı', totalArea: 18600, officeFloors: 6, floorHeight: 4 };
}

const ROOM_TYPES = [
  { id: 'open-office', name: 'Açıq ofis', color: '#338ced', intensityKwhPerSquareMeter: 60 },
  { id: 'cabinet', name: 'Kabinet', color: '#9887ef', intensityKwhPerSquareMeter: 55 },
  { id: 'meeting', name: 'İclas otağı', color: '#00a888', intensityKwhPerSquareMeter: 45 },
  { id: 'lobby', name: 'Lobbi / qəbul', color: '#d28e05', intensityKwhPerSquareMeter: 40 },
  { id: 'canteen', name: 'Yeməkxana', color: '#e76624', intensityKwhPerSquareMeter: 90 },
  { id: 'server', name: 'Server otağı', color: '#eb6263', intensityKwhPerSquareMeter: 900 },
  { id: 'technical', name: 'Texniki otaq', color: '#0aac23', intensityKwhPerSquareMeter: 250 },
  { id: 'security', name: 'Mühafizə', color: '#e24d8b', intensityKwhPerSquareMeter: 70 },
  { id: 'corridor', name: 'Dəhliz / WC', color: '#6b7280', intensityKwhPerSquareMeter: 20 },
];

/* Kateqoriya → zona: mərtəbə, otaq adı, tip, vizual */
const ZONE_LAYOUT = {
  cooling: { floor: 'roof', name: 'Çiller / VRF qurğusu', typeId: 'technical', visualStyle: 'chiller', hoursPerDay: 10 },
  ventilation: { floor: 'roof', name: 'AHU ventilyasiya', typeId: 'technical', visualStyle: 'ahu', hoursPerDay: 12 },
  heating_central: { floor: 'basement', name: 'Qazanxana və nasoslar', typeId: 'technical', visualStyle: 'boiler', hoursPerDay: 24 },
  constant_load: { floor: 'basement', name: 'Server otağı (dəqiq kondisionerlər)', typeId: 'server', visualStyle: 'server', hoursPerDay: 24 },
  idle_equipment: { floor: 'basement', name: 'Elektrik paylayıcı', typeId: 'technical', visualStyle: 'electrical', hoursPerDay: 24 },
  unknown: { floor: 'basement', name: 'Elektrik paylayıcı', typeId: 'technical', visualStyle: 'electrical', hoursPerDay: 24 },
  after_hours: { floor: 'office', name: 'Ofis zonası — işıq və cihazlar', typeId: 'open-office', visualStyle: 'office', hoursPerDay: 11 },
  heating_individual: { floor: 'office', name: 'Kabinetlər — fərdi qızdırıcılar', typeId: 'cabinet', visualStyle: 'cabinet', hoursPerDay: 8 },
};

let idCounter = 0;
function createId(prefix) { idCounter += 1; return prefix + '-a' + Date.now().toString(36) + '-' + idCounter; }

function normalize(text) { return String(text || '').toLocaleLowerCase('az').normalize('NFKD').replace(/̇/g, ''); }

function matchEquipment(category, categories, equipment) {
  const keywords = (categories[category]?.keywords || []).map(normalize).filter(Boolean);
  return equipment.find((group) => keywords.some((keyword) => normalize(group.group_name).includes(keyword))) || null;
}

function room(name, typeId, area, people, extra = {}) {
  const type = ROOM_TYPES.find((item) => item.id === typeId);
  return {
    id: createId('room'), name, typeId, area: Math.max(10, Math.round(area)), people: Math.round(people || 0),
    energyKwhPerYear: Math.round(area * type.intensityKwhPerSquareMeter), anomalyLevel: 0, anomalyKwh: 0,
    visualStyle: 'auto', devices: [], findings: [], ...extra,
  };
}

export function buildModelFromAnalysis(result, parameters, categories) {
  const officeFloorCount = Math.max(1, Math.round(parameters.officeFloors || 1));
  const footprint = (parameters.totalArea || 10000) / (officeFloorCount + 2);
  const footprintWidth = Math.round(Math.sqrt(footprint * 1.63));
  const footprintDepth = Math.round(footprint / footprintWidth);
  const equipment = result.equipment || [];
  const equipmentTotal = equipment.reduce((sum, group) => sum + group.annual_kwh, 0);
  const occupancyValues = (result.hourly?.occupancy || []).filter((value) => value !== null);
  const peakOccupancy = occupancyValues.length ? Math.max(...occupancyValues) : 0;

  /* Tapıntıları zonalara qruplaşdır */
  const zones = {};
  for (const finding of result.findings) {
    const category = ZONE_LAYOUT[finding.category] ? finding.category : 'unknown';
    const layout = ZONE_LAYOUT[category];
    const key = layout.name;
    zones[key] = zones[key] || { category, layout, findings: [], excessKwh: 0, hours: 0 };
    zones[key].findings.push(finding);
    zones[key].excessKwh += finding.excess_kwh;
    zones[key].hours += finding.hour_count;
  }
  const zoneList = Object.values(zones);
  const powers = zoneList.map((zone) => zone.excessKwh / Math.max(1, zone.hours));
  const maximumPower = Math.max(...powers, 0.001);
  const totalExcess = zoneList.reduce((sum, zone) => sum + zone.excessKwh, 0) || 1;

  function zoneRoom(zone) {
    const group = matchEquipment(zone.category, categories, equipment);
    const share = group && equipmentTotal > 0 ? group.annual_kwh / equipmentTotal : zone.excessKwh / totalExcess;
    const area = footprint * Math.min(0.45, Math.max(0.1, share * 1.5));
    const power = zone.excessKwh / Math.max(1, zone.hours);
    const created = room(zone.layout.name, zone.layout.typeId, area, zone.layout.floor === 'office' ? peakOccupancy / officeFloorCount * 0.4 : 0, {
      visualStyle: zone.layout.visualStyle,
      anomalyKwh: Math.round(zone.excessKwh),
      anomalyLevel: Math.round((0.3 + 0.7 * power / maximumPower) * 100) / 100,
      findings: zone.findings.map((finding) => ({
        identifier: finding.identifier, period: finding.start_date + ' – ' + finding.end_date, dayPart: finding.day_part,
        excessKwh: Math.round(finding.excess_kwh), cause: finding.category_label + ': ' + finding.cause, measure: finding.measure, confidence: finding.confidence_level,
      })),
      equipmentGroup: group ? group.group_name : '',
    });
    if (group) {
      created.energyKwhPerYear = Math.round(group.annual_kwh);
      created.devices = [{ id: createId('device'), name: group.group_name, powerKw: Math.round(group.annual_kwh / (250 * zone.layout.hoursPerDay)), hoursPerDay: zone.layout.hoursPerDay }];
    }
    return created;
  }

  const zonesByFloor = { basement: [], office: [], roof: [] };
  for (const zone of zoneList) { zonesByFloor[zone.layout.floor].push(zoneRoom(zone)); }

  function fill(rooms, fillers) {
    const used = rooms.reduce((sum, item) => sum + item.area, 0);
    let remaining = Math.max(footprint - used, footprint * 0.1);
    const result = [...rooms];
    fillers.forEach(([name, typeId, fraction, people], index) => {
      const area = index === fillers.length - 1 ? remaining : Math.min(remaining, footprint * fraction);
      if (area >= 10) { result.push(room(name, typeId, area, people)); remaining -= area; }
    });
    return result;
  }

  const floors = [];
  floors.push({ id: createId('floor'), name: 'Zirzəmi', kind: 'basement', rooms: fill(zonesByFloor.basement, [['Elektrik paylayıcı', 'technical', 0.08, 0], ['Anbar', 'corridor', 0.3, 0], ['Dəhliz', 'corridor', 1, 0]]) });
  floors.push({ id: createId('floor'), name: '1-ci mərtəbə', kind: 'normal', rooms: fill([], [['Lobbi', 'lobby', 0.28, 20], ['Yeməkxana', 'canteen', 0.3, 120], ['Mühafizə postu', 'security', 0.05, 3], ['Konfrans zalı', 'meeting', 0.2, 40], ['Dəhliz / WC', 'corridor', 1, 0]]) });
  const peoplePerFloor = peakOccupancy / officeFloorCount;
  for (let floorNumber = 2; floorNumber <= officeFloorCount + 1; floorNumber += 1) {
    const floorIndex = floorNumber - 2;
    const officeZones = zonesByFloor.office.filter((_, zoneIndex) => zoneIndex % officeFloorCount === floorIndex % officeFloorCount && floorIndex < zonesByFloor.office.length);
    floors.push({ id: createId('floor'), name: floorNumber + '-ci mərtəbə', kind: 'normal', rooms: fill(officeZones, [
      ['Açıq ofis A', 'open-office', 0.38, peoplePerFloor * 0.5], ['Açıq ofis B', 'open-office', 0.25, peoplePerFloor * 0.35],
      ['Kabinetlər', 'cabinet', 0.15, peoplePerFloor * 0.1], ['İclas otağı', 'meeting', 0.06, 10], ['Dəhliz / WC', 'corridor', 1, 0],
    ]) });
  }
  floors.push({ id: createId('floor'), name: 'Dam (texniki)', kind: 'roof', rooms: fill(zonesByFloor.roof, [['Açıq dam', 'corridor', 1, 0]]) });

  return {
    building: { name: parameters.name, city: parameters.city, totalArea: parameters.totalArea, footprintWidth, footprintDepth, floorHeight: parameters.floorHeight },
    roomTypes: ROOM_TYPES.map((type) => ({ ...type })),
    floors,
    source: 'analysis',
  };
}
