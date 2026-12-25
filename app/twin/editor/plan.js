/* Mərtəbə planı (divarlar, açırımlar, düzbucaqlı otaqlar) üzərində saf həndəsi əməliyyatlar — three.js-siz, node testləri ilə.
   Plan formatı: floor.plan = { walls:[{id,x1,z1,x2,z2,thickness,height?}], openings:[{id,wallId,kind:'door'|'window',offset,width,height,sill}] }
   Otaq həndəsəsi: room.rect = { x, z, width, depth } (mərkəz, metr). */
import { layoutRoomsSquarified, interiorFrame, WALL_THICKNESS } from '../layout.js';

export const DOOR_DEFAULT = { width: 1.1, height: 2.2, sill: 0 };
export const WINDOW_DEFAULT = { width: 1.6, height: 1.5, sill: 0.9 };

const round = (value) => Math.round(value * 1000) / 1000;

/* Avtomatik (treemap) düzülüşü redaktə olunan plana çevirir: otaqlar düzbucaqlı alır, aralarında divar və ortada qapı yaranır.
   Görünüş dəyişmir — əvvəlki 3D ilə eynidir, amma indi hər divar, qapı və otaq ayrıca redaktə olunur. */
export function freezeFloorPlan(floor, dimensions, createId) {
  const { width, depth } = dimensions;
  const frame = interiorFrame(width, depth);
  const rectangles = layoutRoomsSquarified(floor.rooms, frame.innerWidth, frame.innerDepth);
  const walls = [];
  const openings = [];
  const addWall = (x1, z1, x2, z2) => {
    const wall = { id: createId('wall'), x1: round(x1), z1: round(z1), x2: round(x2), z2: round(z2), thickness: WALL_THICKNESS };
    walls.push(wall);
    const length = Math.hypot(x2 - x1, z2 - z1);
    if (length >= 2.8) { openings.push({ id: createId('opening'), wallId: wall.id, kind: 'door', offset: round(length / 2), ...DOOR_DEFAULT }); }
  };
  for (const rectangle of rectangles) {
    const left = frame.innerLeft + rectangle.x;
    const front = frame.innerFront + rectangle.z;
    rectangle.room.rect = { x: round(left + rectangle.width / 2), z: round(front + rectangle.depth / 2), width: round(rectangle.width), depth: round(rectangle.depth) };
    const rightEdge = rectangle.x + rectangle.width;
    const backEdge = rectangle.z + rectangle.depth;
    if (rightEdge < frame.innerWidth - 0.05) { addWall(left + rectangle.width, front, left + rectangle.width, front + rectangle.depth); }
    if (backEdge < frame.innerDepth - 0.05) { addWall(left, front + rectangle.depth, left + rectangle.width, front + rectangle.depth); }
    if (rectangle.x < 0.05) { addWall(left, front, left, front + rectangle.depth); }
  }
  floor.plan = { walls, openings };
  return floor.plan;
}

export function rectFromCorners(first, second) {
  const x1 = Math.min(first.x, second.x); const x2 = Math.max(first.x, second.x);
  const z1 = Math.min(first.z, second.z); const z2 = Math.max(first.z, second.z);
  return { x: round((x1 + x2) / 2), z: round((z1 + z2) / 2), width: round(x2 - x1), depth: round(z2 - z1) };
}

export function rectCorners(rect) {
  const halfWidth = rect.width / 2; const halfDepth = rect.depth / 2;
  return [
    { x: rect.x - halfWidth, z: rect.z - halfDepth }, { x: rect.x + halfWidth, z: rect.z - halfDepth },
    { x: rect.x + halfWidth, z: rect.z + halfDepth }, { x: rect.x - halfWidth, z: rect.z + halfDepth }
  ];
}

/* Eyni xətt üzərində və artıq divarla örtülən seqment təkrar divar yaratmır */
export function wallCovered(walls, candidate, tolerance = 0.05) {
  return walls.some((wall) => {
    const sameLine = Math.abs(crossDistance(wall, candidate.x1, candidate.z1)) < tolerance && Math.abs(crossDistance(wall, candidate.x2, candidate.z2)) < tolerance;
    if (!sameLine) { return false; }
    const first = projection(wall, candidate.x1, candidate.z1);
    const second = projection(wall, candidate.x2, candidate.z2);
    const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
    return Math.min(first, second) >= -tolerance && Math.max(first, second) <= length + tolerance;
  });
}
function crossDistance(wall, x, z) {
  const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1) || 1;
  return ((wall.x2 - wall.x1) * (z - wall.z1) - (wall.z2 - wall.z1) * (x - wall.x1)) / length;
}
function projection(wall, x, z) {
  const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1) || 1;
  return ((x - wall.x1) * (wall.x2 - wall.x1) + (z - wall.z1) * (wall.z2 - wall.z1)) / length;
}

/* Düzbucaqlı otağın 4 divarı (artıq olanlar təkrarlanmır). Qaytarır: yeni divarlar */
export function wallsForRect(rect, existingWalls, createId, thickness = WALL_THICKNESS) {
  const corners = rectCorners(rect);
  const created = [];
  for (let index = 0; index < 4; index += 1) {
    const start = corners[index]; const end = corners[(index + 1) % 4];
    const candidate = { x1: round(start.x), z1: round(start.z), x2: round(end.x), z2: round(end.z) };
    if (!wallCovered([...existingWalls, ...created], candidate)) { created.push({ id: createId('wall'), ...candidate, thickness }); }
  }
  return created;
}

/* Divar zəncirindən qapalı kontur: son nöqtə birinciyə yaxındırsa kontur qapanır */
export function isClosedLoop(points, tolerance = 0.3) {
  if (points.length < 4) { return false; }
  const first = points[0]; const last = points[points.length - 1];
  return Math.hypot(first.x - last.x, first.z - last.z) <= tolerance;
}

/* Kontur oxlara paralel düzbucaqlıdırsa onun rect-i, əks halda sərhəd qutusu + polygon */
export function roomGeometryFromLoop(points) {
  const unique = points.slice(0, -1);
  const xs = unique.map((point) => point.x); const zs = unique.map((point) => point.z);
  const rect = rectFromCorners({ x: Math.min(...xs), z: Math.min(...zs) }, { x: Math.max(...xs), z: Math.max(...zs) });
  const axisAligned = unique.length === 4 && unique.every((point, index) => {
    const next = unique[(index + 1) % 4];
    return Math.abs(point.x - next.x) < 0.01 || Math.abs(point.z - next.z) < 0.01;
  });
  return { rect, polygon: axisAligned ? null : unique.map((point) => [round(point.x), round(point.z)]), area: polygonArea(unique) };
}

export function polygonArea(points) {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]; const next = points[(index + 1) % points.length];
    sum += current.x * next.z - next.x * current.z;
  }
  return Math.abs(sum) / 2;
}

/* Otağı ikiyə bölmək: 'vertical' — x üzrə (sol/sağ), 'horizontal' — z üzrə (ön/arxa). Arada divar və qapı yaranır. */
export function splitRect(rect, orientation, ratio = 0.5) {
  if (orientation === 'vertical') {
    const leftWidth = rect.width * ratio;
    return {
      first: { x: round(rect.x - rect.width / 2 + leftWidth / 2), z: rect.z, width: round(leftWidth), depth: rect.depth },
      second: { x: round(rect.x - rect.width / 2 + leftWidth + (rect.width - leftWidth) / 2), z: rect.z, width: round(rect.width - leftWidth), depth: rect.depth },
      wall: { x1: round(rect.x - rect.width / 2 + leftWidth), z1: round(rect.z - rect.depth / 2), x2: round(rect.x - rect.width / 2 + leftWidth), z2: round(rect.z + rect.depth / 2) }
    };
  }
  const frontDepth = rect.depth * ratio;
  return {
    first: { x: rect.x, z: round(rect.z - rect.depth / 2 + frontDepth / 2), width: rect.width, depth: round(frontDepth) },
    second: { x: rect.x, z: round(rect.z - rect.depth / 2 + frontDepth + (rect.depth - frontDepth) / 2), width: rect.width, depth: round(rect.depth - frontDepth) },
    wall: { x1: round(rect.x - rect.width / 2), z1: round(rect.z - rect.depth / 2 + frontDepth), x2: round(rect.x + rect.width / 2), z2: round(rect.z - rect.depth / 2 + frontDepth) }
  };
}

/* Divarın açırımlarla kəsilmiş hissələri: [{ start, end, kind:'solid'|'door'|'window', opening? }] — uzunluq boyu metrlə */
export function wallPieces(wall, openings) {
  const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
  const own = openings.filter((opening) => opening.wallId === wall.id)
    .map((opening) => ({ opening, start: Math.max(0, opening.offset - opening.width / 2), end: Math.min(length, opening.offset + opening.width / 2) }))
    .filter((item) => item.end - item.start > 0.05)
    .sort((first, second) => first.start - second.start);
  const pieces = [];
  let cursor = 0;
  for (const item of own) {
    if (item.start > cursor + 0.01) { pieces.push({ start: cursor, end: item.start, kind: 'solid' }); }
    const start = Math.max(cursor, item.start);
    if (item.end > start + 0.01) { pieces.push({ start, end: item.end, kind: item.opening.kind, opening: item.opening }); }
    cursor = Math.max(cursor, item.end);
  }
  if (length > cursor + 0.01) { pieces.push({ start: cursor, end: length, kind: 'solid' }); }
  return pieces;
}

/* Nöqtəyə ən yaxın divar və onun üzərində mövqe (açırım yerləşdirmək üçün) */
export function nearestWall(point, walls, maxDistance = 1.0) {
  let best = null;
  for (const wall of walls) {
    const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
    if (length < 0.01) { continue; }
    const t = Math.max(0, Math.min(1, ((point.x - wall.x1) * (wall.x2 - wall.x1) + (point.z - wall.z1) * (wall.z2 - wall.z1)) / (length * length)));
    const x = wall.x1 + (wall.x2 - wall.x1) * t; const z = wall.z1 + (wall.z2 - wall.z1) * t;
    const distance = Math.hypot(point.x - x, point.z - z);
    if (distance <= maxDistance && (!best || distance < best.distance)) { best = { wall, offset: t * length, length, distance, x, z }; }
  }
  return best;
}

/* Açırım divardan kənara çıxmasın */
export function clampOpeningOffset(offset, width, wallLength) {
  return round(Math.max(width / 2 + 0.05, Math.min(wallLength - width / 2 - 0.05, offset)));
}
