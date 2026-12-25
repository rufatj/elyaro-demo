/* İnsanların planlaşdırılması (saf funksiyalar, node testləri): miqyas "1 fiqur = N nəfər", otaqlara paylanma. */

export const MAX_FIGURES = 160;
const NICE_SCALES = [1, 2, 5, 10, 20, 25, 50, 100];
const OCCUPIED_TYPES = new Set(['open-office', 'cabinet', 'meeting', 'lobby', 'canteen', 'security']);

/* 1 fiqur = N nəfər: pik sayı MAX_FIGURES-ə sığdıran ən kiçik "dəyirmi" N */
export function chooseScale(peakPeople, maxFigures = MAX_FIGURES) {
  for (const scale of NICE_SCALES) { if (peakPeople / scale <= maxFigures) { return scale; } }
  return Math.ceil(peakPeople / maxFigures);
}
export function figureCount(people, scale) { return people <= 0 ? 0 : Math.max(1, Math.round(people / scale)); }

/* Otaqların paylanma çəkiləri: tutum → insan sayı → sahə (yalnız insan olan otaq tipləri); dəhliz/lobbi/parkinq kiçik pay */
export function distributionWeights(model, hour) {
  const targets = [];
  model.floors.forEach((floor, floorIndex) => {
    if (floor.kind === 'roof') { return; }
    for (const room of floor.rooms) {
      const workHours = room.workHours || null;
      const outside = workHours && hour !== null && (hour < workHours.start || hour >= workHours.end);
      let weight = Number(room.capacity) || Number(room.people) || 0;
      if (!weight && OCCUPIED_TYPES.has(room.typeId)) { weight = (Number(room.area) || 0) / 12; }
      if (room.typeId === 'corridor') { weight = Math.max(weight, (Number(room.area) || 0) / 60); }
      if (room.typeId === 'parking') { weight = Math.max(weight, (Number(room.area) || 0) / 150); }
      if (outside) { weight *= 0.05; }
      if (weight > 0) { targets.push({ floorIndex, floor, room, weight }); }
    }
  });
  const total = targets.reduce((sum, target) => sum + target.weight, 0) || 1;
  for (const target of targets) { target.share = target.weight / total; }
  return targets;
}

/* N fiquru otaqlara bölmək (ən böyük qalıq metodu) */
export function allocateFigures(targets, count) {
  const raw = targets.map((target) => target.share * count);
  const allocation = raw.map(Math.floor);
  let remaining = count - allocation.reduce((sum, value) => sum + value, 0);
  const order = raw.map((value, index) => [value - Math.floor(value), index]).sort((first, second) => second[0] - first[0]);
  for (let index = 0; remaining > 0 && index < order.length; index += 1, remaining -= 1) { allocation[order[index][1]] += 1; }
  return allocation;
}

