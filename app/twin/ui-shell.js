/* HUD qabığı: yığılan/açılan panellər (animasiya ilə), sol dokun kənara sürüşməsi, "⋯ Daha çox" menyusu, "ⓘ Rənglər" legendi,
   status çipi (👥 insan · FPS), 3D etiketlərin genişlənməsi. Vəziyyət localStorage-da yadda qalır; təqdimatda panellər avtomatik yığılır.
   Animasiyalar CSS-dədir (200–300 ms, ease-out, transform/opacity/height); prefers-reduced-motion açıqdırsa animasiyasız. */

const $ = (selector) => document.querySelector(selector);
const STORAGE_KEY = 'theta-ui-state';
const DEFAULTS = { titleOpen: false, anomaliesOpen: false, dockHidden: false, legendPinned: false, pillOpen: false, showFps: false, railCollapsed: false };

export function createUiShell(api) {
  const twin = $('#twin');
  let ui = load();
  let presentingSnapshot = null;

  function load() {
    try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}) }; } catch (error) { return { ...DEFAULTS }; }
  }
  function save() {
    if (presentingSnapshot) { return; }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(ui)); } catch (error) { /* keç */ }
  }
  function set(key, value, persist = true) {
    ui[key] = value;
    apply();
    if (persist) { save(); }
  }

  /* Vəziyyəti DOM-a tətbiq edir (sinif və aria) */
  function apply() {
    $('#hud-title').classList.toggle('open', ui.titleOpen);
    $('#title-toggle').setAttribute('aria-expanded', String(ui.titleOpen));
    const anomalies = $('#anomaly-panel');
    anomalies.classList.toggle('open', ui.anomaliesOpen);
    $('#anomaly-toggle').setAttribute('aria-expanded', String(ui.anomaliesOpen));
    twin.classList.toggle('dock-hidden', ui.dockHidden);
    $('#left-dock').setAttribute('aria-hidden', String(ui.dockHidden));
    $('#legend-wrap').classList.toggle('open', ui.legendPinned);
    $('#legend-button').setAttribute('aria-expanded', String(ui.legendPinned));
    $('#status-pill').classList.toggle('open', ui.pillOpen);
    $('#pill-toggle').setAttribute('aria-expanded', String(ui.pillOpen));
    $('#pill-fps').hidden = !ui.showFps;
    $('#fps-button').classList.toggle('on', ui.showFps);
    twin.classList.toggle('rail-collapsed', ui.railCollapsed);
    $('#rail-toggle').setAttribute('aria-expanded', String(!ui.railCollapsed));
    $('#rail-toggle .tool-label').textContent = ui.railCollapsed ? 'Aç' : 'Yığ';
  }

  /* Anomaliya kartlarına ardıcıl gecikmə (stagger) indeksi */
  function staggerCards() {
    document.querySelectorAll('#anomaly-list .anomaly-card').forEach((card, index) => card.style.setProperty('--i', String(Math.min(index, 10))));
  }

  /* ---------- Hadisələr ---------- */
  $('#title-toggle').addEventListener('click', () => set('titleOpen', !ui.titleOpen));
  $('#anomaly-toggle').addEventListener('click', () => { staggerCards(); set('anomaliesOpen', !ui.anomaliesOpen); });
  $('#dock-hide').addEventListener('click', () => set('dockHidden', true));
  $('#dock-handle').addEventListener('click', () => set('dockHidden', false));
  $('#legend-button').addEventListener('click', () => set('legendPinned', !ui.legendPinned));
  $('#pill-toggle').addEventListener('click', () => set('pillOpen', !ui.pillOpen));
  $('#fps-button').addEventListener('click', () => set('showFps', !ui.showFps));
  $('#rail-toggle').addEventListener('click', () => set('railCollapsed', !ui.railCollapsed));

  const moreButton = $('#more-button');
  const moreMenu = $('#more-menu');
  function setMenu(open) {
    moreMenu.classList.toggle('open', open);
    moreButton.setAttribute('aria-expanded', String(open));
    moreButton.classList.toggle('on', open);
  }
  moreButton.addEventListener('click', (event) => { event.stopPropagation(); setMenu(!moreMenu.classList.contains('open')); });
  document.addEventListener('click', (event) => { if (moreMenu.classList.contains('open') && !moreMenu.contains(event.target) && event.target !== moreButton) { setMenu(false); } });
  /* Görünüş seçiləndə və ya bir dəfəlik əməliyyatdan sonra menyu bağlanır; açar-söndür düymələrində açıq qalır */
  moreMenu.addEventListener('click', (event) => { if (event.target.closest('[data-view], .menu-action')) { setTimeout(() => setMenu(false), 120); } });
  window.addEventListener('keydown', (event) => {
    const tag = (event.target.tagName || '').toLowerCase();
    if (event.key === 'Escape' && moreMenu.classList.contains('open')) { setMenu(false); event.stopPropagation(); return; }
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.ctrlKey || event.metaKey || event.altKey) { return; }
    if (event.key === '[') { set('dockHidden', true); }
    if (event.key === ']') { set('dockHidden', false); }
  }, true);

  /* 3D etiket: klik — tam mətn açıq qalır (hover-də də açılır, CSS) */
  $('#stage-host').addEventListener('click', (event) => {
    const tag = event.target.closest('.zone-tag');
    if (!tag) { return; }
    tag.classList.toggle('expanded');
    event.stopPropagation();
  });

  /* Təqdimat: panellər avtomatik yığılır, bitəndə əvvəlki vəziyyət qayıdır (yadda saxlanılmır) */
  new MutationObserver(() => {
    const presenting = twin.classList.contains('presenting');
    if (presenting && !presentingSnapshot) {
      presentingSnapshot = { ...ui };
      ui = { ...ui, titleOpen: false, anomaliesOpen: false, legendPinned: false, pillOpen: false };
      setMenu(false);
      apply();
    } else if (!presenting && presentingSnapshot) {
      ui = presentingSnapshot;
      presentingSnapshot = null;
      apply();
    }
  }).observe(twin, { attributes: true, attributeFilter: ['class'] });

  /* Alt panellər timeline-ın real hündürlüyünə görə yerləşir (saat rejimində timeline böyüyür — üst-üstə düşməsin) */
  const timeline = $('#timeline');
  const updateBottomSpace = () => {
    const host = twin.getBoundingClientRect();
    const top = timeline.getBoundingClientRect().top;
    if (top > 0) { twin.style.setProperty('--bottom-space', Math.round(host.bottom - top + 10) + 'px'); }
  };
  new ResizeObserver(updateBottomSpace).observe(timeline);
  window.addEventListener('resize', updateBottomSpace);
  updateBottomSpace();

  apply();

  return {
    /* Aktiv görünüş menyudadırsa "⋯" düyməsində nöqtə */
    setActiveView(view) { moreButton.classList.toggle('has-active', view === 'cutaway' || view === 'exploded'); },
    setPeople(text) { $('#pill-people').textContent = text; },
    setFps(text) { $('#pill-fps').textContent = text; },
    staggerCards,
    state: () => ({ ...ui }),
    set
  };
}
