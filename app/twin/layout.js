/* Otaqların avtomatik düzülməsi (squarified treemap) və mərtəbənin daxili sahəsinin həndəsəsi. Saf modul — node testləri. */

/* ---------- Otaqların düzülməsi: squarified treemap ---------- */
export function layoutRoomsSquarified(rooms, width, depth) {
  if (rooms.length === 0) { return []; }
  const totalArea = rooms.reduce((sum, room) => sum + Math.max(Number(room.area) || 1, 1), 0);
  const scale = (width * depth) / totalArea;
  const items = rooms.map((room) => ({ room, value: Math.max(Number(room.area) || 1, 1) * scale }));
  items.sort((first, second) => second.value - first.value);
  const rectangles = [];
  let free = { x: 0, z: 0, width, depth };
  let row = [];
  function worstAspect(currentRow, sideLength) {
    const rowSum = currentRow.reduce((sum, item) => sum + item.value, 0);
    let worst = 0;
    for (const item of currentRow) {
      const thickness = rowSum / sideLength;
      const length = item.value / thickness;
      worst = Math.max(worst, thickness / length, length / thickness);
    }
    return worst;
  }
  function placeRow(currentRow) {
    const rowSum = currentRow.reduce((sum, item) => sum + item.value, 0);
    if (free.width >= free.depth) {
      const rowWidth = rowSum / free.depth;
      let offsetZ = free.z;
      for (const item of currentRow) {
        const itemDepth = item.value / rowWidth;
        rectangles.push({ room: item.room, x: free.x, z: offsetZ, width: rowWidth, depth: itemDepth });
        offsetZ += itemDepth;
      }
      free = { x: free.x + rowWidth, z: free.z, width: free.width - rowWidth, depth: free.depth };
    } else {
      const rowDepth = rowSum / free.width;
      let offsetX = free.x;
      for (const item of currentRow) {
        const itemWidth = item.value / rowDepth;
        rectangles.push({ room: item.room, x: offsetX, z: free.z, width: itemWidth, depth: rowDepth });
        offsetX += itemWidth;
      }
      free = { x: free.x, z: free.z + rowDepth, width: free.width, depth: free.depth - rowDepth };
    }
  }
  for (const item of items) {
    const sideLength = Math.min(free.width, free.depth);
    const rowWithItem = row.concat([item]);
    if (row.length === 0 || worstAspect(rowWithItem, sideLength) <= worstAspect(row, sideLength)) { row = rowWithItem; } else { placeRow(row); row = [item]; }
  }
  if (row.length > 0) { placeRow(row); }
  return rectangles;
}


export const SLAB_THICKNESS = 0.32;
export const WALL_THICKNESS = 0.14;
export const INTERIOR_MARGIN = 0.9;

/* Mərtəbənin otaqlar üçün daxili sahəsi: qərb tərəfdə lift + pilləkən nüvəsi var */
export function interiorFrame(width, depth) {
  const coreWidth = Math.min(9, width * 0.16);
  const innerLeft = -width / 2 + INTERIOR_MARGIN + coreWidth;
  const innerWidth = width / 2 - INTERIOR_MARGIN - innerLeft;
  const innerDepth = depth - INTERIOR_MARGIN * 2;
  const innerFront = -depth / 2 + INTERIOR_MARGIN;
  return { coreWidth, innerLeft, innerWidth, innerDepth, innerFront };
}
