/* Snapping (2D, yuxarıdan baxış — x və z oxları): tor, divarın ucu, ortası, kəsişmə, divar xəttinə proyeksiya, ox kilidi.
   Saf funksiyalar — three.js-siz, node testləri ilə yoxlanılır. Seqment: { x1, z1, x2, z2, id? } */

export function snapToGrid(value, step) {
  if (!step || step <= 0) { return value; }
  return Math.round(value / step) * step;
}

export function snapPointToGrid(point, step) {
  return { x: snapToGrid(point.x, step), z: snapToGrid(point.z, step) };
}

/* Nöqtənin seqmentə ən yaxın nöqtəsi: t ∈ [0, 1] seqment boyu mövqedir */
export function closestPointOnSegment(point, segment) {
  const dx = segment.x2 - segment.x1;
  const dz = segment.z2 - segment.z1;
  const lengthSquared = dx * dx + dz * dz;
  let t = lengthSquared > 0 ? ((point.x - segment.x1) * dx + (point.z - segment.z1) * dz) / lengthSquared : 0;
  t = Math.max(0, Math.min(1, t));
  const x = segment.x1 + dx * t;
  const z = segment.z1 + dz * t;
  return { x, z, t, distance: Math.hypot(point.x - x, point.z - z) };
}

export function segmentLength(segment) { return Math.hypot(segment.x2 - segment.x1, segment.z2 - segment.z1); }
export function segmentAngle(segment) { return Math.atan2(segment.z2 - segment.z1, segment.x2 - segment.x1); }

/* İki seqmentin kəsişməsi (yoxdursa null) */
export function segmentIntersection(first, second) {
  const d1x = first.x2 - first.x1; const d1z = first.z2 - first.z1;
  const d2x = second.x2 - second.x1; const d2z = second.z2 - second.z1;
  const denominator = d1x * d2z - d1z * d2x;
  if (Math.abs(denominator) < 1e-9) { return null; }
  const s = ((second.x1 - first.x1) * d2z - (second.z1 - first.z1) * d2x) / denominator;
  const u = ((second.x1 - first.x1) * d1z - (second.z1 - first.z1) * d1x) / denominator;
  if (s < -1e-6 || s > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) { return null; }
  return { x: first.x1 + d1x * s, z: first.z1 + d1z * s };
}

/* Divarların xarakterik nöqtələri: uclar, ortalar, kəsişmələr */
export function keyPoints(segments) {
  const points = [];
  segments.forEach((segment, index) => {
    points.push({ x: segment.x1, z: segment.z1, kind: 'endpoint' });
    points.push({ x: segment.x2, z: segment.z2, kind: 'endpoint' });
    points.push({ x: (segment.x1 + segment.x2) / 2, z: (segment.z1 + segment.z2) / 2, kind: 'midpoint' });
    for (let otherIndex = index + 1; otherIndex < segments.length; otherIndex += 1) {
      const crossing = segmentIntersection(segment, segments[otherIndex]);
      if (crossing) { points.push({ ...crossing, kind: 'intersection' }); }
    }
  });
  return points;
}

/* Ox kilidi (Shift): nöqtə başlanğıc nöqtədən yalnız üfüqi və ya şaquli istiqamətdə hərəkət edir */
export function lockToAxis(point, origin) {
  if (!origin) { return point; }
  return Math.abs(point.x - origin.x) >= Math.abs(point.z - origin.z) ? { x: point.x, z: origin.z } : { x: origin.x, z: point.z };
}

/* Əsas snap funksiyası. Prioritet: xarakterik nöqtə → divar xətti → tor. Alt basılıbsa (disabled) heç nə etmir.
   options: { grid, segments, threshold, axisOrigin, disabled } */
export function snapPoint(point, options = {}) {
  const { grid = 0.5, segments = [], threshold = 0.6, axisOrigin = null, disabled = false } = options;
  let candidate = axisOrigin ? lockToAxis(point, axisOrigin) : { x: point.x, z: point.z };
  if (disabled) { return { x: candidate.x, z: candidate.z, kind: 'none' }; }
  let best = null;
  for (const keyPoint of keyPoints(segments)) {
    const distance = Math.hypot(keyPoint.x - candidate.x, keyPoint.z - candidate.z);
    if (distance <= threshold && (!best || distance < best.distance)) { best = { x: keyPoint.x, z: keyPoint.z, kind: keyPoint.kind, distance }; }
  }
  if (best) { return best; }
  for (const segment of segments) {
    const closest = closestPointOnSegment(candidate, segment);
    if (closest.distance <= threshold * 0.75 && (!best || closest.distance < best.distance)) {
      best = { x: closest.x, z: closest.z, kind: 'wall', distance: closest.distance, segment, angle: segmentAngle(segment) };
    }
  }
  if (best) {
    /* Divar üzərində də tor addımı ilə hərəkət: seqment boyunca məsafə yuvarlaqlaşdırılır */
    const along = closestPointOnSegment(best, best.segment);
    const length = segmentLength(best.segment);
    if (grid > 0 && length > 0) {
      const t = Math.max(0, Math.min(1, snapToGrid(along.t * length, grid) / length));
      best.x = best.segment.x1 + (best.segment.x2 - best.segment.x1) * t;
      best.z = best.segment.z1 + (best.segment.z2 - best.segment.z1) * t;
    }
    return best;
  }
  const gridded = snapPointToGrid(candidate, grid);
  return { x: gridded.x, z: gridded.z, kind: grid > 0 ? 'grid' : 'none' };
}

/* Obyekti divara "yapışdırmaq": obyektin mərkəzi divara threshold-dan yaxındırsa, arxası divara söykənir və divara paralel fırlanır.
   depth — obyektin divara perpendikulyar ölçüsü. Qaytarır: { x, z, rotation } və ya null */
export function snapObjectToWall(center, depth, segments, threshold = 0.8) {
  let best = null;
  for (const segment of segments) {
    const closest = closestPointOnSegment(center, segment);
    const reach = closest.distance - depth / 2;
    if (reach <= threshold && closest.t > 0.001 && closest.t < 0.999 && (!best || closest.distance < best.closest.distance)) { best = { segment, closest }; }
  }
  if (!best) { return null; }
  const { segment, closest } = best;
  const angle = segmentAngle(segment);
  /* Obyekt divarın hansı tərəfindədir: normal həmin tərəfə yönəlir */
  let normalX = -Math.sin(angle); let normalZ = Math.cos(angle);
  if ((center.x - closest.x) * normalX + (center.z - closest.z) * normalZ < 0) { normalX = -normalX; normalZ = -normalZ; }
  const offset = depth / 2 + (segment.thickness || 0.14) / 2;
  return { x: closest.x + normalX * offset, z: closest.z + normalZ * offset, rotation: Math.atan2(normalX, normalZ), segment };
}

/* Ölçü xətləri üçün: nöqtədən 4 ox istiqamətində (+x, −x, +z, −z) ən yaxın divara qədər məsafə */
export function axisDistancesToWalls(point, segments, maxDistance = 200) {
  const directions = [
    { name: '+x', dx: 1, dz: 0 }, { name: '-x', dx: -1, dz: 0 }, { name: '+z', dx: 0, dz: 1 }, { name: '-z', dx: 0, dz: -1 }
  ];
  const result = [];
  for (const direction of directions) {
    const ray = { x1: point.x, z1: point.z, x2: point.x + direction.dx * maxDistance, z2: point.z + direction.dz * maxDistance };
    let nearest = null;
    for (const segment of segments) {
      const crossing = segmentIntersection(ray, segment);
      if (!crossing) { continue; }
      const distance = Math.hypot(crossing.x - point.x, crossing.z - point.z);
      if (distance > 0.01 && (!nearest || distance < nearest.distance)) { nearest = { ...crossing, distance }; }
    }
    if (nearest) { result.push({ direction: direction.name, from: { x: point.x, z: point.z }, to: { x: nearest.x, z: nearest.z }, distance: nearest.distance }); }
  }
  return result;
}

/* Düzbucaqlının (mərkəz, en, dərinlik, fırlanma) dörd kənarı seqment kimi */
export function rectangleSegments(centerX, centerZ, width, depth, rotation = 0, idPrefix = 'edge') {
  const cos = Math.cos(rotation); const sin = Math.sin(rotation);
  const corners = [[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]].map(([u, v]) => ({
    x: centerX + u * cos + v * sin, z: centerZ - u * sin + v * cos
  }));
  return corners.map((corner, index) => {
    const next = corners[(index + 1) % 4];
    return { id: idPrefix + '-' + index, x1: corner.x, z1: corner.z, x2: next.x, z2: next.z };
  });
}

/* Metrlə ölçü mətni (Azərbaycan formatı: vergül) */
export function formatMeters(value) {
  const rounded = Math.round(value * 100) / 100;
  return rounded.toFixed(rounded % 1 === 0 ? 0 : 2).replace('.', ',') + ' m';
}
