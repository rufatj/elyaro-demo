/* Eksperimental: plan şəklindən (PNG/JPG/PDF səhifəsi) divar tanıma — öz alqoritmimiz, kitabxanasız.
   Plan çertyojlarında divarlar əsasən üfüqi/şaquli qalın tünd xətlərdir: binarizasiya → sətir/sütun üzrə uzun tünd hissələr →
   qonşu sətirlərdə üst-üstə düşən hissələr bir "zolaq"a birləşir (zolağın eni = divarın qalınlığı) → orta xətt seqmenti.
   Nəticə redaktə olunan divarlara çevrilir; dəqiqlik şəklin keyfiyyətindən asılıdır (UI-da "Eksperimental" yazılır). */

export function binarize(imageData, threshold = 110) {
  const { data, width, height } = imageData;
  const dark = new Uint8Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4;
    const alpha = data[offset + 3] === undefined ? 255 : data[offset + 3];
    const luminance = 0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2];
    dark[index] = alpha > 64 && luminance < threshold ? 1 : 0;
  }
  return dark;
}

/* Bir sətrin (və ya sütunun) uzun tünd hissələri: kiçik boşluqlar (maxGap) bağışlanır */
function runsOf(get, length, minLength, maxGap) {
  const runs = [];
  let start = -1; let lastDark = -1;
  for (let position = 0; position <= length; position += 1) {
    const isDark = position < length && get(position);
    if (isDark) { if (start < 0) { start = position; } lastDark = position; continue; }
    if (start >= 0 && (position === length || position - lastDark > maxGap)) {
      if (lastDark - start + 1 >= minLength) { runs.push([start, lastDark]); }
      start = -1;
    }
  }
  return runs;
}

/* Qonşu sətirlərdəki üst-üstə düşən hissələri zolaqlara birləşdirir */
function bandsOf(runsByLine, minOverlap = 0.7) {
  const bands = [];
  let open = [];
  runsByLine.forEach((runs, line) => {
    const next = [];
    for (const [from, to] of runs) {
      const match = open.find((band) => {
        const overlap = Math.min(band.to, to) - Math.max(band.from, from);
        return overlap >= minOverlap * Math.min(band.to - band.from, to - from);
      });
      if (match) { match.from = Math.min(match.from, from); match.to = Math.max(match.to, to); match.lineEnd = line; next.push(match); open = open.filter((band) => band !== match); }
      else { next.push({ from, to, lineStart: line, lineEnd: line }); }
    }
    bands.push(...open);
    open = next;
  });
  bands.push(...open);
  return bands;
}

/* options: { threshold, minLength (px), maxGap (px), maxThickness (px), minThickness (px) }
   Qaytarır: [{ x1, y1, x2, y2, thickness }] piksel koordinatlarında */
export function detectWallSegments(imageData, options = {}) {
  const { width, height } = imageData;
  const minLength = options.minLength ?? Math.max(20, Math.round(Math.min(width, height) * 0.04));
  const maxGap = options.maxGap ?? 2;
  const maxThickness = options.maxThickness ?? Math.max(6, Math.round(Math.min(width, height) * 0.03));
  const minThickness = options.minThickness ?? 2;
  const dark = options.dark || binarize(imageData, options.threshold ?? 110);
  const horizontalRuns = [];
  for (let y = 0; y < height; y += 1) { horizontalRuns.push(runsOf((x) => dark[y * width + x], width, minLength, maxGap)); }
  const verticalRuns = [];
  for (let x = 0; x < width; x += 1) { verticalRuns.push(runsOf((y) => dark[y * width + x], height, minLength, maxGap)); }
  const segments = [];
  for (const band of bandsOf(horizontalRuns)) {
    const thickness = band.lineEnd - band.lineStart + 1;
    if (thickness < minThickness || thickness > maxThickness) { continue; }
    const y = (band.lineStart + band.lineEnd) / 2;
    segments.push({ x1: band.from, y1: y, x2: band.to, y2: y, thickness, orientation: 'horizontal' });
  }
  for (const band of bandsOf(verticalRuns)) {
    const thickness = band.lineEnd - band.lineStart + 1;
    if (thickness < minThickness || thickness > maxThickness) { continue; }
    const x = (band.lineStart + band.lineEnd) / 2;
    segments.push({ x1: x, y1: band.from, x2: x, y2: band.to, thickness, orientation: 'vertical' });
  }
  return segments;
}

/* Piksel → model koordinatı: altlığın mərkəzi (centerX, centerZ), metr/piksel, fırlanma yoxdur */
export function pixelSegmentsToWalls(segments, transform, createId) {
  const { width, height, metersPerPixel, centerX = 0, centerZ = 0 } = transform;
  const toModel = (x, y) => ({ x: centerX + (x - width / 2) * metersPerPixel, z: centerZ + (y - height / 2) * metersPerPixel });
  return segments.map((segment) => {
    const a = toModel(segment.x1, segment.y1); const b = toModel(segment.x2, segment.y2);
    return { id: createId('wall'), x1: round(a.x), z1: round(a.z), x2: round(b.x), z2: round(b.z), thickness: round(Math.min(0.6, Math.max(0.08, segment.thickness * metersPerPixel))), detected: true };
  }).filter((wall) => Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1) >= 0.5);
}
function round(value) { return Math.round(value * 1000) / 1000; }
