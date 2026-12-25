/* DXF importu: divarlar, qapılar, pəncərələr, otaqlar və cihaz blokları (layer-lərə görə) → mərtəbə planı.
   Saf çevirmə (convertDxf) three.js və DOM-dan asılı deyil — node testləri. Parser: vendor/dxf-parser (MIT), lazım olanda yüklənir.
   Koordinatlar: DXF (x, y) → model (x, −y) metrlə; çertyojun mərkəzi mərtəbənin mərkəzinə gətirilir. */

export const UNIT_SCALES = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };
export const UNIT_LABELS = { mm: 'millimetr', cm: 'santimetr', m: 'metr', in: 'düym', ft: 'fut' };
const INSUNITS = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };

/* Blok adı → kataloq: redaktə olunan cədvəl (nümunə — layihənin blok adlarına uyğunlaşdırın) */
export const DEFAULT_BLOCK_MAP = [
  { pattern: 'ROZETKA|SOCKET|OUTLET|RZ', catalogId: 'socket-16a' },
  { pattern: 'SPLIT|KONDIS|AC_|A/C|HVAC_UNIT', catalogId: 'ac-split-12k' },
  { pattern: 'KOMP|COMPUTER|PC|WORKSTATION', catalogId: 'desktop-pc' },
  { pattern: 'MONITOR|DISPLAY', catalogId: 'monitor-24' },
  { pattern: 'PRINTER|PRINT', catalogId: 'printer-laser' },
  { pattern: 'LIGHT|LAMP|ISIQ|LUM', catalogId: 'led-panel' },
  { pattern: 'PANEL|SHIT|SIT_|DB_|SCHIT', catalogId: 'panel-1p-40a' },
  { pattern: 'FRIDGE|SOYUDUCU', catalogId: 'fridge' },
  { pattern: 'TV|TELEVIZOR', catalogId: 'tv-55' },
  { pattern: 'CAM|CCTV|KAMERA', catalogId: 'cctv-camera' }
];

/* Layer-in rolu adına görə təxmin edilir (istifadəçi dəyişə bilər) */
export function guessLayerRole(name) {
  const text = String(name || '').toUpperCase();
  if (/WALL|DIVAR|STENA|A-WALL|MURO/.test(text)) { return 'wall'; }
  if (/DOOR|QAPI|DVER|A-DOOR/.test(text)) { return 'door'; }
  if (/WIN|PƏNCƏRƏ|PENCERE|OKNO|A-GLAZ/.test(text)) { return 'window'; }
  if (/ROOM|OTAQ|SPACE|ZONE|A-AREA/.test(text)) { return 'room'; }
  if (/EQUIP|DEVICE|CIHAZ|ELEC|E-|POWER|SOCKET|LIGHT/.test(text)) { return 'device'; }
  return 'ignore';
}

export function guessUnits(dxf) {
  const code = dxf && dxf.header ? Number(dxf.header.$INSUNITS) : NaN;
  return INSUNITS[code] || null;
}

/* Layer-lər üzrə xülasə (dialoq üçün) */
export function summarizeDxf(dxf) {
  const layers = new Map();
  for (const entity of dxf.entities || []) {
    const name = entity.layer || '0';
    if (!layers.has(name)) { layers.set(name, { name, count: 0, types: {}, role: guessLayerRole(name) }); }
    const layer = layers.get(name);
    layer.count += 1;
    layer.types[entity.type] = (layer.types[entity.type] || 0) + 1;
  }
  const blocks = [...new Set((dxf.entities || []).filter((entity) => entity.type === 'INSERT').map((entity) => entity.name))];
  return { layers: [...layers.values()].sort((first, second) => second.count - first.count), blocks, units: guessUnits(dxf) };
}

function polylineSegments(entity) {
  const vertices = entity.vertices || [];
  const segments = [];
  for (let index = 1; index < vertices.length; index += 1) { segments.push([vertices[index - 1], vertices[index]]); }
  if ((entity.shape || entity.closed) && vertices.length > 2) { segments.push([vertices[vertices.length - 1], vertices[0]]); }
  return segments;
}
function arcSegments(entity, steps = 8) {
  const segments = [];
  let start = entity.startAngle || 0; let end = entity.endAngle || Math.PI * 2;
  if (end < start) { end += Math.PI * 2; }
  let previous = null;
  for (let index = 0; index <= steps; index += 1) {
    const angle = start + (end - start) * index / steps;
    const point = { x: entity.center.x + Math.cos(angle) * entity.radius, y: entity.center.y + Math.sin(angle) * entity.radius };
    if (previous) { segments.push([previous, point]); }
    previous = point;
  }
  return segments;
}
function entitySegments(entity) {
  if (entity.type === 'LINE') { return [[entity.vertices[0], entity.vertices[1]]]; }
  if (entity.type === 'LWPOLYLINE' || entity.type === 'POLYLINE') { return polylineSegments(entity); }
  if (entity.type === 'ARC') { return arcSegments(entity); }
  return [];
}

/* Paralel cüt xətlər (divarın iki üzü) bir qalınlıqlı divara birləşir: aralıq 5–60 sm, üst-üstə düşmə ≥ 60% */
export function mergeParallelPairs(segments, options = {}) {
  const minimum = options.minThickness ?? 0.05;
  const maximum = options.maxThickness ?? 0.6;
  const used = new Set();
  const walls = [];
  const info = segments.map((segment) => {
    const dx = segment.x2 - segment.x1; const dz = segment.z2 - segment.z1;
    const length = Math.hypot(dx, dz);
    return { segment, length, ux: dx / (length || 1), uz: dz / (length || 1) };
  });
  for (let first = 0; first < info.length; first += 1) {
    if (used.has(first) || info[first].length < 0.05) { continue; }
    const a = info[first];
    let best = null;
    for (let second = first + 1; second < info.length; second += 1) {
      if (used.has(second)) { continue; }
      const b = info[second];
      if (Math.abs(a.ux * b.uz - a.uz * b.ux) > 0.02) { continue; }
      const distance = Math.abs((b.segment.x1 - a.segment.x1) * -a.uz + (b.segment.z1 - a.segment.z1) * a.ux);
      if (distance < minimum || distance > maximum) { continue; }
      const project = (x, z) => (x - a.segment.x1) * a.ux + (z - a.segment.z1) * a.uz;
      const b1 = project(b.segment.x1, b.segment.z1); const b2 = project(b.segment.x2, b.segment.z2);
      const overlap = Math.min(a.length, Math.max(b1, b2)) - Math.max(0, Math.min(b1, b2));
      if (overlap < 0.6 * Math.min(a.length, b.length)) { continue; }
      if (!best || distance < best.distance) { best = { second, distance, b1, b2 }; }
    }
    if (best) {
      used.add(first); used.add(best.second);
      const b = info[best.second];
      const start = Math.max(0, Math.min(best.b1, best.b2)); const end = Math.min(a.length, Math.max(best.b1, best.b2));
      /* Orta xətt: iki üz arasında */
      const normalX = -a.uz; const normalZ = a.ux;
      const side = Math.sign((b.segment.x1 - a.segment.x1) * normalX + (b.segment.z1 - a.segment.z1) * normalZ) || 1;
      const offsetX = normalX * side * best.distance / 2; const offsetZ = normalZ * side * best.distance / 2;
      walls.push({ x1: a.segment.x1 + a.ux * start + offsetX, z1: a.segment.z1 + a.uz * start + offsetZ, x2: a.segment.x1 + a.ux * end + offsetX, z2: a.segment.z1 + a.uz * end + offsetZ, thickness: best.distance });
    }
  }
  info.forEach((item, index) => { if (!used.has(index) && item.length >= 0.05) { walls.push({ ...item.segment, thickness: options.defaultThickness ?? 0.14 }); } });
  return walls;
}

function polygonArea(points) {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) { const current = points[index]; const next = points[(index + 1) % points.length]; sum += current.x * next.z - next.x * current.z; }
  return Math.abs(sum) / 2;
}
function pointInPolygon(point, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[index]; const b = polygon[previous];
    if (((a.z > point.z) !== (b.z > point.z)) && (point.x < (b.x - a.x) * (point.z - a.z) / ((b.z - a.z) || 1e-9) + a.x)) { inside = !inside; }
  }
  return inside;
}

/* Əsas çevirmə. options: { units, roles: {layer: role}, blockMap, center: {x, z} | null, createId }
   Qaytarır: { walls, openings, rooms:[{name, rect, polygon, area, devices:[{catalogId, position}]}], outlets:[], panels:[], bounds, unmatchedBlocks, stats } */
export function convertDxf(dxf, options = {}) {
  const scale = UNIT_SCALES[options.units || guessUnits(dxf) || 'mm'];
  const roles = options.roles || {};
  const roleOf = (entity) => roles[entity.layer || '0'] || guessLayerRole(entity.layer);
  const createId = options.createId || ((prefix) => prefix + '-' + Math.random().toString(36).slice(2, 9));
  const toModel = (point) => ({ x: point.x * scale, z: -point.y * scale });
  const wallSegments = [];
  const openingEntities = [];
  const roomPolygons = [];
  const blockInserts = [];
  for (const entity of dxf.entities || []) {
    const role = roleOf(entity);
    if (role === 'ignore') { continue; }
    if (entity.type === 'INSERT') { blockInserts.push({ entity, role }); continue; }
    if (role === 'wall') {
      for (const [from, to] of entitySegments(entity)) { const a = toModel(from); const b = toModel(to); wallSegments.push({ x1: a.x, z1: a.z, x2: b.x, z2: b.z }); }
    } else if (role === 'door' || role === 'window') {
      openingEntities.push({ entity, role });
    } else if (role === 'room' && (entity.type === 'LWPOLYLINE' || entity.type === 'POLYLINE') && (entity.shape || entity.closed) && (entity.vertices || []).length >= 3) {
      roomPolygons.push({ points: entity.vertices.map(toModel), name: entity.name || null });
    }
  }
  let walls = mergeParallelPairs(wallSegments, options);
  /* Otaq poliqonu yoxdursa: divar layer-indəki qapalı poliliniyalar (4–2000 m²) otaq sayılır */
  if (!roomPolygons.length) {
    for (const entity of dxf.entities || []) {
      if (roleOf(entity) === 'wall' && (entity.type === 'LWPOLYLINE' || entity.type === 'POLYLINE') && (entity.shape || entity.closed)) {
        const points = entity.vertices.map(toModel);
        const area = polygonArea(points);
        if (area >= 4 && area <= 2000) { roomPolygons.push({ points, name: null }); }
      }
    }
  }
  /* Sərhəd və mərkəzləmə */
  const xs = []; const zs = [];
  /* Sərhəd divarların xarici üzlərindən (xam xətlər) — bina konturu qalınlığı da əhatə etsin */
  for (const wall of wallSegments) { xs.push(wall.x1, wall.x2); zs.push(wall.z1, wall.z2); }
  for (const room of roomPolygons) { for (const point of room.points) { xs.push(point.x); zs.push(point.z); } }
  if (!xs.length) { return { walls: [], openings: [], rooms: [], outlets: [], panels: [], bounds: null, unmatchedBlocks: [], stats: { walls: 0, openings: 0, rooms: 0, devices: 0 } }; }
  const bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
  bounds.width = bounds.maxX - bounds.minX; bounds.depth = bounds.maxZ - bounds.minZ;
  const target = options.center || { x: 0, z: 0 };
  const shiftX = target.x - (bounds.minX + bounds.maxX) / 2; const shiftZ = target.z - (bounds.minZ + bounds.maxZ) / 2;
  const shift = (point) => ({ x: round(point.x + shiftX), z: round(point.z + shiftZ) });
  walls = walls.map((wall) => ({ id: createId('wall'), x1: round(wall.x1 + shiftX), z1: round(wall.z1 + shiftZ), x2: round(wall.x2 + shiftX), z2: round(wall.z2 + shiftZ), thickness: round(Math.max(0.05, wall.thickness)) }));
  const rooms = roomPolygons.map((room, index) => {
    const points = room.points.map(shift);
    const minX = Math.min(...points.map((point) => point.x)); const maxX = Math.max(...points.map((point) => point.x));
    const minZ = Math.min(...points.map((point) => point.z)); const maxZ = Math.max(...points.map((point) => point.z));
    const area = polygonArea(points);
    const rectangular = points.length === 4 && Math.abs(area - (maxX - minX) * (maxZ - minZ)) < 0.01 * area + 0.01;
    return { name: room.name || 'Otaq ' + (index + 1), points, area: round(area), rect: { x: round((minX + maxX) / 2), z: round((minZ + maxZ) / 2), width: round(maxX - minX), depth: round(maxZ - minZ) }, polygon: rectangular ? null : points.map((point) => [point.x, point.z]), devices: [] };
  });
  /* Qapı/pəncərə: obyektin mərkəzi ən yaxın divara açırım kimi yerləşir */
  const openings = [];
  const addOpening = (center, kind, width) => {
    let best = null;
    for (const wall of walls) {
      const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
      if (length < 0.3) { continue; }
      const t = Math.max(0, Math.min(1, ((center.x - wall.x1) * (wall.x2 - wall.x1) + (center.z - wall.z1) * (wall.z2 - wall.z1)) / (length * length)));
      const distance = Math.hypot(center.x - (wall.x1 + (wall.x2 - wall.x1) * t), center.z - (wall.z1 + (wall.z2 - wall.z1) * t));
      if (distance < 1.2 && (!best || distance < best.distance)) { best = { wall, length, offset: t * length, distance }; }
    }
    if (!best) { return; }
    const openingWidth = Math.min(Math.max(width || (kind === 'door' ? 0.9 : 1.2), 0.5), best.length - 0.1);
    openings.push({ id: createId('opening'), wallId: best.wall.id, kind, offset: round(Math.max(openingWidth / 2 + 0.05, Math.min(best.length - openingWidth / 2 - 0.05, best.offset))), width: round(openingWidth), height: kind === 'door' ? 2.1 : 1.5, sill: kind === 'door' ? 0 : 0.9 });
  };
  for (const { entity, role } of openingEntities) {
    const points = entitySegments(entity).flat().map((point) => shift(toModel(point)));
    if (!points.length) { continue; }
    const minX = Math.min(...points.map((point) => point.x)); const maxX = Math.max(...points.map((point) => point.x));
    const minZ = Math.min(...points.map((point) => point.z)); const maxZ = Math.max(...points.map((point) => point.z));
    addOpening({ x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }, role, Math.max(maxX - minX, maxZ - minZ));
  }
  /* Bloklar: qapı/pəncərə layer-indədirsə açırım, əks halda blok adına görə kataloq cihazı */
  const blockMap = (options.blockMap || DEFAULT_BLOCK_MAP).map((entry) => ({ ...entry, regex: safeRegex(entry.pattern) }));
  const outlets = []; const panels = []; const unmatched = new Map();
  let deviceCount = 0;
  for (const { entity, role } of blockInserts) {
    const position = shift(toModel(entity.position || { x: 0, y: 0 }));
    const name = String(entity.name || '');
    if (role === 'door' || role === 'window' || /DOOR|QAPI/i.test(name) || /WIN|PENCERE/i.test(name)) {
      addOpening(position, role === 'window' || /WIN|PENCERE/i.test(name) ? 'window' : 'door', null);
      continue;
    }
    const match = blockMap.find((entry) => entry.regex && entry.regex.test(name));
    if (!match) { unmatched.set(name, (unmatched.get(name) || 0) + 1); continue; }
    const rotation = -((entity.rotation || 0) * Math.PI / 180);
    if (match.catalogId.startsWith('socket') || match.catalogId.startsWith('extension')) { outlets.push({ catalogId: match.catalogId, position, rotation, blockName: name }); continue; }
    if (match.catalogId.startsWith('panel')) { panels.push({ catalogId: match.catalogId, position, rotation, blockName: name }); continue; }
    const room = rooms.find((candidate) => pointInPolygon(position, candidate.points)) || null;
    if (room) { room.devices.push({ catalogId: match.catalogId, position, rotation, blockName: name }); deviceCount += 1; }
    else { unmatched.set(name + ' (otaqdan kənar)', (unmatched.get(name + ' (otaqdan kənar)') || 0) + 1); }
  }
  return {
    walls, openings, rooms, outlets, panels, bounds: { width: round(bounds.width), depth: round(bounds.depth) },
    unmatchedBlocks: [...unmatched.entries()].map(([name, count]) => ({ name, count })),
    stats: { walls: walls.length, openings: openings.length, rooms: rooms.length, devices: deviceCount + outlets.length + panels.length }
  };
}
function safeRegex(pattern) { try { return new RegExp(pattern, 'i'); } catch (error) { return null; } }
function round(value) { return Math.round(value * 1000) / 1000; }

/* Brauzerdə parser-i yükləmək (UMD skript → window.DxfParser) */
let parserPromise = null;
export function loadDxfParser(baseUrl = new URL('../../vendor/dxf-parser/dxf-parser.js', import.meta.url).href) {
  if (typeof window !== 'undefined' && window.DxfParser) { return Promise.resolve(window.DxfParser); }
  if (!parserPromise) {
    parserPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = baseUrl;
      script.onload = () => resolve(window.DxfParser);
      script.onerror = () => reject(new Error('dxf-parser yüklənmədi'));
      document.head.appendChild(script);
    });
  }
  return parserPromise;
}
