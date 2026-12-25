/* Yüklər: quraşdırılmış güc, saat-saat model yükü (cihaz × iş rejimi), illik kVt·saat, "Model vs sayğac", Cihaz modeli dəqiqliyi
   (CV(RMSE), NMBE), elektrik xətləri üzrə yük, avadanlıq faylından kalibrlənmiş nümunə dəsti. Saf modul — node testləri.
   Model: P(h) = Σ [ nominal × yük əmsalı × f(h) + gözləmə × (1 − f(h)) ] × say. f(h) — iş rejiminin həmin saatdakı payı (0…1). */
import { solarPosition, daylightFactor } from '../sun.js';

export function catalogIndex(catalog) { return new Map(catalog.items.map((item) => [item.id, item])); }

/* Cihazın spesifikasiyası: kataloqdan və ya köhnə (kataloqsuz) {powerKw, hoursPerDay} formatından */
export function deviceSpec(device, index) {
  const item = device.catalogId ? index.get(device.catalogId) : null;
  if (item) {
    return { ratedW: item.ratedPowerW, standbyW: item.standbyPowerW || 0, schedule: item.schedule || 'always', loadFactor: item.loadFactor ?? 1, lighting: Boolean(item.lighting), lightGroup: item.lightGroup || null, category: item.category, item };
  }
  const hours = Math.max(0, Math.min(24, Number(device.hoursPerDay) || 0));
  return { ratedW: (Number(device.powerKw) || 0) * 1000, standbyW: 0, schedule: 'legacy', loadFactor: 1, legacyFraction: (hours / 24) * (250 / 365), lighting: /işıq/i.test(device.name || ''), lightGroup: null, category: 'legacy', item: null };
}

/* Modeldəki bütün yüklər: otaq cihazları (əsas bina və korpuslar), enerji işlədən ərazi obyektləri, girişin hava pərdəsi */
export function enumerateLoads(model, index) {
  const loads = [];
  const push = (device, scope) => {
    const spec = deviceSpec(device, index);
    if (spec.item && spec.item.entity) { return; }
    loads.push({ device, scope, spec, quantity: Math.max(0, Number(device.quantity) || 1), powerSource: device.powerSource === 'city' ? 'city' : 'building' });
  };
  for (const floor of model.floors) {
    for (const room of floor.rooms) { for (const device of room.devices || []) { push(device, { floorId: floor.id, roomId: room.id }); } }
  }
  for (const annex of model.annexes || []) {
    for (const floor of annex.floors || []) {
      for (const room of floor.rooms) { for (const device of room.devices || []) { push(device, { annexId: annex.id, floorId: floor.id, roomId: room.id }); } }
    }
  }
  for (const object of (model.site && model.site.objects) || []) {
    if (object.catalogId && index.has(object.catalogId)) { push({ id: object.id, name: index.get(object.catalogId).name, catalogId: object.catalogId, quantity: 1, powerSource: object.powerSource }, { site: true, siteObjectId: object.id }); }
  }
  const facade = model.building && model.building.facadeLights;
  if (facade && facade.enabled !== false && index.has(facade.catalogId || 'facade-flood')) {
    push({ id: 'facade-lights', name: 'Fasad işıqları', catalogId: facade.catalogId || 'facade-flood', quantity: facadeLightCount(model.building), powerSource: 'building', estimated: true }, { site: true, facade: true });
  }
  const entrance = model.building && model.building.entrance;
  if (entrance && entrance.airCurtain !== false && index.has('air-curtain')) {
    push({ id: 'entrance-air-curtain', name: 'Hava pərdəsi (əsas giriş)', catalogId: 'air-curtain', quantity: Math.max(1, Math.round(Number(entrance.doors) || 4)), powerSource: 'building' }, { entrance: true });
  }
  const elevators = model.building && model.building.elevators;
  if (elevators && Number(elevators.count) > 0) {
    push({ id: 'building-elevators', name: 'Lift sistemi', powerKw: Number(elevators.powerKw) || 15, hoursPerDay: Number(elevators.hoursPerDay) || 8, quantity: Number(elevators.count) || 1, powerSource: elevators.powerSource }, { building: true, elevators: true });
  }
  push({ id: 'emergency-exit-lights', name: 'Təxliyə çıxışı işıqları', powerKw: 0.02, hoursPerDay: 24, quantity: Math.max(1, model.floors.length - 1), powerSource: 'building' }, { building: true, emergency: true });
  return loads;
}

export function facadeLightCount(building) {
  const width = Math.max(Number(building.footprintWidth) || 60, 16);
  const depth = Math.max(Number(building.footprintDepth) || 36, 12);
  const spacing = Math.max(3, Number(building.facadeLights && building.facadeLights.spacing) || 12);
  return Math.max(4, Math.round((2 * (width + depth)) / spacing));
}

/* ---------- Saatlıq kontekst: insan payı, temperatur, günəş, iş günü ---------- */
export function buildHourContexts(hourly, location) {
  if (!hourly || !hourly.timestamp || !hourly.timestamp.length) { return null; }
  const occupancy = hourly.occupancy || [];
  const peak = Math.max(1, ...occupancy.filter((value) => value !== null && value !== undefined));
  const contexts = new Array(hourly.timestamp.length);
  for (let index = 0; index < hourly.timestamp.length; index += 1) {
    const stamp = String(hourly.timestamp[index]);
    const date = stamp.slice(0, 10);
    const hour = Number(stamp.slice(11, 13)) || 0;
    const sun = solarPosition(date, hour + 0.5, location);
    contexts[index] = {
      date, hour, occupancyFraction: Math.max(0, Math.min(1, (Number(occupancy[index]) || 0) / peak)),
      temperature: Number(hourly.temperature ? hourly.temperature[index] : 15), sunAltitude: sun.altitude, daylight: daylightFactor(sun.altitude)
    };
  }
  return { contexts, peakOccupancy: peak };
}

/* İş rejiminin həmin saatdakı payı (0…1). Fərziyyələr kataloqun "schedules" bölməsində yazılıb. */
export function scheduleFactor(schedule, context, spec) {
  const occupied = Math.min(1, context.occupancyFraction / 0.8);
  switch (schedule) {
    case 'always': return 1;
    case 'office': return occupied;
    case 'occupancy': return context.occupancyFraction;
    case 'intermittent': return occupied;
    case 'cooling': return Math.max(0, Math.min(1, (context.temperature - 20) / 10)) * (0.3 + 0.7 * occupied);
    case 'heating': return Math.max(0, Math.min(1, (16 - context.temperature) / 14)) * (0.4 + 0.6 * occupied);
    case 'ventilation': return occupied > 0.05 ? 1 : 0.1;
    case 'night': return 1 - context.daylight;
    case 'parking': return 0.5 + 0.5 * occupied;
    case 'parking-co': return 0.15 + 0.85 * occupied * 0.5;
    case 'event': return 0;
    case 'ev': return occupied * 0.5;
    case 'legacy': return spec ? spec.legacyFraction : 0;
    default: return occupied;
  }
}

function loadPowerW(load, factor) {
  const { ratedW, standbyW, loadFactor } = load.spec;
  return load.quantity * (ratedW * loadFactor * factor + standbyW * (1 - factor));
}
/* Bir cihazın (yükün) həmin saatdakı gücü, W */
export function loadAtHour(load, context, overrides) {
  let factor = scheduleFactor(load.spec.schedule, context, load.spec);
  if (overrides && load.spec.lightGroup && overrides.lightsOff && overrides.lightsOff.has(load.spec.lightGroup)) { return 0; }
  if (overrides && overrides.factorFor) { factor = overrides.factorFor(load, factor, context); }
  return loadPowerW(load, factor);
}

/* İllik kVt·saat (hər yük üçün) — saatlıq kontekst varsa 8760 saat üzrə; yoxdursa null */
export function annualEnergy(loads, hourContexts) {
  if (!hourContexts) { return loads.map(() => null); }
  const sums = new Map();
  const result = [];
  for (const load of loads) {
    const key = load.spec.schedule + '|' + (load.spec.legacyFraction || 0);
    if (!sums.has(key)) {
      let total = 0;
      for (const context of hourContexts.contexts) { total += scheduleFactor(load.spec.schedule, context, load.spec); }
      sums.set(key, total);
    }
    const onHours = sums.get(key);
    const hours = hourContexts.contexts.length;
    result.push(load.quantity * (load.spec.ratedW * load.spec.loadFactor * onHours + load.spec.standbyW * (hours - onHours)) / 1000);
  }
  return result;
}

/* Saat-saat model yükü (kW) — yalnız binanın şəbəkəsi (şəhər xətti cəmə daxil deyil) */
export function hourlyModel(loads, hourContexts, overrides) {
  if (!hourContexts) { return null; }
  const building = loads.filter((load) => load.powerSource !== 'city');
  return hourContexts.contexts.map((context) => building.reduce((sum, load) => sum + loadAtHour(load, context, overrides), 0) / 1000);
}

/* ASHRAE Guideline 14 göstəriciləri: CV(RMSE) və NMBE, % (p = 1) */
export function accuracyMetrics(modeled, measured) {
  const pairs = [];
  for (let index = 0; index < Math.min(modeled.length, measured.length); index += 1) {
    const measuredValue = Number(measured[index]);
    if (Number.isFinite(measuredValue) && Number.isFinite(modeled[index])) { pairs.push([modeled[index], measuredValue]); }
  }
  const count = pairs.length;
  if (count < 3) { return null; }
  const mean = pairs.reduce((sum, [, value]) => sum + value, 0) / count;
  const squared = pairs.reduce((sum, [model, value]) => sum + (value - model) ** 2, 0);
  const bias = pairs.reduce((sum, [model, value]) => sum + (value - model), 0);
  return { cvrmse: Math.sqrt(squared / (count - 1)) / mean * 100, nmbe: bias / ((count - 1) * mean) * 100, count, meanMeasured: mean, meanModeled: pairs.reduce((sum, [model]) => sum + model, 0) / count };
}

/* Cəmlər: bina (öz şəbəkəsi), şəhər xətti, ərazi, mərtəbələr, otaqlar, korpuslar, işıqlandırmanın payı */
export function summarizeLoads(loads, annual) {
  const empty = () => ({ installedW: 0, annualKwh: 0, lightingW: 0, lightingKwh: 0, count: 0 });
  const summary = { building: empty(), city: empty(), site: empty(), floors: {}, rooms: {}, annexes: {}, hasAnnual: annual.some((value) => value !== null) };
  const add = (bucket, load, energy) => {
    const installed = load.quantity * load.spec.ratedW;
    bucket.installedW += installed;
    bucket.annualKwh += energy || 0;
    bucket.count += load.quantity;
    if (load.spec.lighting) { bucket.lightingW += installed; bucket.lightingKwh += energy || 0; }
  };
  loads.forEach((load, index) => {
    const energy = annual[index];
    if (load.powerSource === 'city') { add(summary.city, load, energy); return; }
    add(summary.building, load, energy);
    if (load.scope.site || load.scope.entrance) { add(summary.site, load, energy); }
    if (load.scope.floorId) { add(summary.floors[load.scope.floorId] = summary.floors[load.scope.floorId] || empty(), load, energy); }
    if (load.scope.roomId) { add(summary.rooms[load.scope.roomId] = summary.rooms[load.scope.roomId] || empty(), load, energy); }
    if (load.scope.annexId) { add(summary.annexes[load.scope.annexId] = summary.annexes[load.scope.annexId] || empty(), load, energy); }
  });
  return summary;
}

/* ---------- Elektrik şəbəkəsi: rozetka/uzatma → panel, yük və hədd ---------- */
export const LINE_VOLTAGE = 230;
export function outletCapacityW(outlet) { return Math.round((Number(outlet.ratedAmps) || 16) * LINE_VOLTAGE); }
export function panelCapacityW(panel) {
  const amps = Number(panel.ratedAmps) || 40;
  return Math.round((Number(panel.phases) || 1) === 3 ? Math.sqrt(3) * 400 * amps : LINE_VOLTAGE * amps);
}
export function electricalLoads(model, index) {
  const devicesByOutlet = new Map();
  const visit = (device) => {
    if (!device.outletId) { return; }
    const spec = deviceSpec(device, index);
    const watts = spec.ratedW * Math.max(0, Number(device.quantity) || 1);
    devicesByOutlet.set(device.outletId, (devicesByOutlet.get(device.outletId) || 0) + watts);
  };
  for (const floor of model.floors) { for (const room of floor.rooms) { (room.devices || []).forEach(visit); } }
  for (const annex of model.annexes || []) { for (const floor of annex.floors || []) { for (const room of floor.rooms) { (room.devices || []).forEach(visit); } } }
  const outlets = model.electrical.outlets || [];
  const outletLoad = new Map();
  const computeOutlet = (outlet, depth = 0) => {
    if (outletLoad.has(outlet.id)) { return outletLoad.get(outlet.id); }
    if (depth > 10) { return 0; }
    let total = devicesByOutlet.get(outlet.id) || 0;
    for (const child of outlets.filter((item) => item.parentId === outlet.id)) { total += computeOutlet(child, depth + 1); }
    outletLoad.set(outlet.id, total);
    return total;
  };
  const result = { outlets: {}, panels: {}, warnings: [] };
  for (const outlet of outlets) {
    const load = computeOutlet(outlet);
    const capacity = outletCapacityW(outlet);
    const ratio = capacity > 0 ? load / capacity : 0;
    result.outlets[outlet.id] = { loadW: load, capacityW: capacity, ratio, status: lineStatus(ratio) };
    if (ratio > 0.8) { result.warnings.push({ kind: 'outlet', id: outlet.id, ratio, loadW: load, capacityW: capacity }); }
  }
  for (const panel of model.electrical.panels || []) {
    const load = outlets.filter((outlet) => outlet.parentId === panel.id).reduce((sum, outlet) => sum + computeOutlet(outlet), 0);
    const capacity = panelCapacityW(panel);
    const ratio = capacity > 0 ? load / capacity : 0;
    result.panels[panel.id] = { loadW: load, capacityW: capacity, ratio, status: lineStatus(ratio) };
    if (ratio > 0.8) { result.warnings.push({ kind: 'panel', id: panel.id, ratio, loadW: load, capacityW: capacity }); }
  }
  return result;
}
export function lineStatus(ratio) { return ratio > 1 ? 'over' : ratio > 0.8 ? 'warn' : 'ok'; }

/* ---------- Avadanlıq faylından kalibrlənmiş "təxmini nümunə dəsti" ----------
   Hər qrup kateqoriyaya açar sözlərlə uyğunlaşdırılır; şablondakı cihazlar arasında pay (share) fərziyyədir;
   say = round(qrupun kVt·saatı × pay / bir cihazın illik kVt·saatı) — beləcə modellənən illik enerji fayldakına yaxın olur. */
export function matchGroupCategory(groupName, categories) {
  const text = normalize(groupName);
  let best = null;
  for (const [category, config] of Object.entries(categories || {})) {
    const hits = (config.keywords || []).map(normalize).filter((keyword) => keyword && text.includes(keyword)).length;
    if (hits > 0 && (!best || hits > best.hits)) { best = { category, hits }; }
  }
  return best ? best.category : null;
}
function normalize(text) { return String(text || '').toLocaleLowerCase('az').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/̇/g, ''); }

export function calibrateEquipmentGroups(groups, catalog, categories, hourContexts) {
  const index = catalogIndex(catalog);
  const report = [];
  const unmatched = [];
  const usedCategories = new Set();
  for (const group of groups || []) {
    const category = matchGroupCategory(group.group_name, categories);
    const template = category && catalog.groupTemplates.find((item) => item.category === category && !usedCategories.has(item.category));
    if (!template) { unmatched.push({ group: group.group_name, annualKwh: group.annual_kwh, reason: category ? 'Bu kateqoriya üçün şablon artıq istifadə olunub' : 'Açar sözlərlə kateqoriya tapılmadı' }); continue; }
    usedCategories.add(category);
    const items = [];
    let modeledKwh = 0;
    for (const entry of template.items) {
      const item = index.get(entry.id);
      const probe = { device: { catalogId: item.id, quantity: 1 }, spec: deviceSpec({ catalogId: item.id }, index), quantity: 1, powerSource: 'building', scope: {} };
      const perUnit = annualEnergy([probe], hourContexts)[0];
      const target = group.annual_kwh * entry.share;
      const count = perUnit && perUnit > 0 ? Math.max(1, Math.round(target / perUnit)) : 1;
      const modeled = perUnit ? count * perUnit : null;
      modeledKwh += modeled || 0;
      items.push({ catalogId: item.id, name: item.name, count, perUnitKwh: perUnit, targetKwh: target, modeledKwh: modeled, roomKey: entry.roomKey || null, roomType: entry.roomType || null, share: entry.share });
    }
    /* Yuvarlaqlaşdırma qalığını ən kiçik vahidli cihazın sayı ilə bağlayırıq (iri cihazların sayı tam ədəd olduğundan) */
    const finer = items.filter((entry) => entry.perUnitKwh > 0).sort((first, second) => first.perUnitKwh - second.perUnitKwh)[0];
    if (finer) {
      const adjustment = Math.round((group.annual_kwh - modeledKwh) / finer.perUnitKwh);
      if (adjustment !== 0 && finer.count + adjustment >= 1) {
        finer.count += adjustment;
        finer.modeledKwh = finer.count * finer.perUnitKwh;
        modeledKwh = items.reduce((sum, entry) => sum + (entry.modeledKwh || 0), 0);
      }
    }
    report.push({ group: group.group_name, category, fileKwh: group.annual_kwh, modeledKwh, differencePercent: group.annual_kwh > 0 ? (modeledKwh - group.annual_kwh) / group.annual_kwh * 100 : 0, items });
  }
  return { report, unmatched };
}

/* Kalibrlənmiş dəsti binanın otaqlarına yerləşdirir (əvvəlki nümunə dəsti və həmin qrupun köhnə "toplu" cihazları silinir) */
export function placeCalibratedSet(model, calibration, createId) {
  const groupNames = new Set(calibration.report.map((row) => row.group));
  const allRooms = [];
  for (const floor of model.floors) { for (const room of floor.rooms) { allRooms.push({ floor, room }); } }
  for (const { room } of allRooms) {
    room.devices = (room.devices || []).filter((device) => !device.estimated && !(device.catalogId === undefined && groupNames.has(device.name)));
  }
  const placed = [];
  for (const row of calibration.report) {
    for (const item of row.items) {
      let targets = item.roomKey ? allRooms.filter(({ room }) => room.zoneKey === item.roomKey) : allRooms.filter(({ room }) => room.typeId === item.roomType);
      if (!targets.length) { targets = allRooms.filter(({ floor }) => !floor.underground && floor.kind !== 'roof').slice(0, 1); }
      const totalArea = targets.reduce((sum, { room }) => sum + (Number(room.area) || 1), 0);
      let remaining = item.count;
      targets.forEach(({ room }, targetIndex) => {
        const share = targetIndex === targets.length - 1 ? remaining : Math.round(item.count * (Number(room.area) || 1) / totalArea);
        const quantity = Math.max(0, Math.min(remaining, share));
        if (quantity <= 0) { return; }
        remaining -= quantity;
        const device = { id: createId('device'), name: item.name, catalogId: item.catalogId, quantity, estimated: true, groupName: row.group, powerSource: 'building' };
        room.devices.push(device);
        placed.push({ roomId: room.id, deviceId: device.id, quantity });
      });
    }
  }
  model.equipmentCalibration = { createdAt: new Date().toISOString(), report: calibration.report, unmatched: calibration.unmatched };
  return placed;
}
