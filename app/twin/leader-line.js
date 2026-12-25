/* Təqdimat: seçilmiş otaqdan məlumat kartına "lider xətti". Otağın mərkəzi hər kadrda kameradan ekrana proyeksiya
   olunur, xətt kartın ən yaxın kənarına birləşir; kamera uçuşu bitəndən sonra çəkilir (draw-in), üstündə axan nöqtələr və
   otaq nöqtəsində nəbz halqaları var. Animasiyalar Parametrlər → "Animasiyalar" sönülü olanda dayanır (motion-off). */
const SVG_NS = 'http://www.w3.org/2000/svg';
const DRAW_MS = 750;
const CORNER_GAP = 26;

export function createLeaderLine(api) {
  const twin = document.getElementById('twin');
  const stageHost = document.getElementById('stage-host');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'leader');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path class="leader__glow"/><path class="leader__path"/><path class="leader__flow"/>'
    + '<circle class="leader__ring leader__ring--first" r="9"/><circle class="leader__ring leader__ring--second" r="9"/>'
    + '<circle class="leader__dot" r="6.5"/><circle class="leader__end" r="5"/>';
  const label = document.createElement('div');
  label.className = 'leader-label';
  twin.append(svg, label);
  const [glow, path, flow] = svg.querySelectorAll('path');
  const [ringFirst, ringSecond, dot, end] = svg.querySelectorAll('circle');
  let current = null;

  function show({ roomIds, card, delayMs = 1700, labelText = '' }) {
    current = { roomIds: (roomIds || []).filter((roomId) => api.building.roomEntries.has(roomId)), card, delayMs, labelText, shownAt: performance.now(), roomId: null, visibleSince: 0 };
    setVisible(false);
    if (!current.roomIds.length || !card) { current = null; }
  }
  function hide() { current = null; setVisible(false); }
  function setVisible(visible) {
    svg.classList.toggle('is-on', visible);
    label.classList.toggle('is-on', visible);
    if (!visible && current) { current.visibleSince = 0; }
  }

  /* Kadrın mərkəzinə ən yaxın otaq: kamera fokuslandıqdan sonra bir dəfə seçilir */
  function pickRoom() {
    const target = api.stage.controls.target;
    let best = null; let bestDistance = Infinity;
    for (const roomId of current.roomIds) {
      const center = api.building.roomWorldCenter(roomId);
      if (!center) { continue; }
      const distance = center.distanceTo(target);
      if (distance < bestDistance) { bestDistance = distance; best = roomId; }
    }
    return best;
  }

  function roomLabel(roomId) {
    if (current.labelText) { return current.labelText; }
    const entry = api.building.roomEntries.get(roomId);
    const floor = api.state.model.floors[entry.floorIndex];
    const others = current.roomIds.length - 1;
    return `${floor ? floor.name + ' · ' : ''}${entry.room.name}${others > 0 ? ` (+${others} otaq)` : ''}`;
  }

  function anchorOnCard(x, y, rect) {
    let endX = Math.min(Math.max(x, rect.left + CORNER_GAP), rect.right - CORNER_GAP);
    let endY = Math.min(Math.max(y, rect.top + CORNER_GAP), rect.bottom - CORNER_GAP);
    let side;
    if (x < rect.left) { endX = rect.left; side = 'vertical'; }
    else if (x > rect.right) { endX = rect.right; side = 'vertical'; }
    else if (y < rect.top) { endY = rect.top; side = 'horizontal'; }
    else { endY = rect.bottom; side = 'horizontal'; }
    return { endX, endY, side };
  }

  function update(now) {
    if (!current) { return; }
    if (now - current.shownAt < current.delayMs || api.stage.isFlying()) { setVisible(false); return; }
    if (!current.roomId) { current.roomId = pickRoom(); }
    const world = current.roomId ? api.building.roomWorldCenter(current.roomId) : null;
    if (!world) { setVisible(false); return; }
    const projected = world.project(api.stage.camera);
    const card = current.card.getBoundingClientRect();
    if (projected.z > 1 || Math.abs(projected.x) > 1.05 || Math.abs(projected.y) > 1.05 || card.width === 0) { setVisible(false); return; }
    const box = twin.getBoundingClientRect();
    const stage = stageHost.getBoundingClientRect();
    const x = stage.left - box.left + (projected.x + 1) / 2 * stage.width;
    const y = stage.top - box.top + (1 - projected.y) / 2 * stage.height;
    const rect = { left: card.left - box.left, right: card.right - box.left, top: card.top - box.top, bottom: card.bottom - box.top };
    if (x > rect.left && x < rect.right && y > rect.top && y < rect.bottom) { setVisible(false); return; }
    const { endX, endY, side } = anchorOnCard(x, y, rect);
    const curve = side === 'vertical'
      ? `M${x.toFixed(1)},${y.toFixed(1)} C${((x + endX) / 2).toFixed(1)},${y.toFixed(1)} ${((x + endX) / 2).toFixed(1)},${endY.toFixed(1)} ${endX.toFixed(1)},${endY.toFixed(1)}`
      : `M${x.toFixed(1)},${y.toFixed(1)} C${x.toFixed(1)},${((y + endY) / 2).toFixed(1)} ${endX.toFixed(1)},${((y + endY) / 2).toFixed(1)} ${endX.toFixed(1)},${endY.toFixed(1)}`;
    for (const element of [glow, path, flow]) { element.setAttribute('d', curve); }
    for (const circle of [ringFirst, ringSecond, dot]) { circle.setAttribute('cx', x.toFixed(1)); circle.setAttribute('cy', y.toFixed(1)); }
    end.setAttribute('cx', endX.toFixed(1));
    end.setAttribute('cy', endY.toFixed(1));
    if (!current.visibleSince) { current.visibleSince = now; label.textContent = roomLabel(current.roomId); setVisible(true); }
    const motionOff = document.documentElement.classList.contains('motion-off');
    const progress = motionOff ? 1 : Math.min(1, (now - current.visibleSince) / DRAW_MS);
    const length = path.getTotalLength();
    const drawn = (length * (1 - Math.pow(1 - progress, 3))).toFixed(1);
    path.style.strokeDasharray = `${drawn} ${length.toFixed(1)}`;
    glow.style.strokeDasharray = path.style.strokeDasharray;
    flow.style.opacity = progress >= 1 ? '1' : '0';
    end.style.opacity = progress >= 1 ? '1' : '0';
    /* Etiket otaq nöqtəsinin altında (üstdə tapıntı teqi var), kartdan uzaq tərəfdə; soldakı təqvimin üstünə düşmür */
    let labelLeft = endX > x ? x - label.offsetWidth - 14 : x + 14;
    const calendar = document.getElementById('intro-calendar');
    const intro = document.getElementById('intro');
    if (calendar && intro && !intro.hidden) {
      const calendarRight = calendar.getBoundingClientRect().right - box.left;
      if (labelLeft < calendarRight + 8) { labelLeft = Math.min(calendarRight + 8, rect.left - label.offsetWidth - 8); }
    }
    label.style.transform = `translate(${Math.max(8, labelLeft).toFixed(0)}px, ${(y + 14).toFixed(0)}px)`;
  }

  return { show, hide, update };
}
