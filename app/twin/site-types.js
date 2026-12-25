/* Ərazi obyektlərinin növləri və defolt ərazinin (meydança, yol, ağaclar, fənərlər…) model obyektlərinə çevrilməsi.
   Saf modul (three.js-siz) — node testlərində də istifadə olunur. */

/* size: [en, hündürlük, dərinlik] metrlə — seçim qutusu və snapping üçün. powered: işıq/cihaz kimi enerji işlədir. */
export const SITE_OBJECT_TYPES = {
  plaza: { name: 'Meydança (plitə)', group: 'Səki və yollar', size: [1, 0.2, 1], resizable: true },
  road: { name: 'Yol', group: 'Səki və yollar', size: [1, 0.1, 1], resizable: true },
  sidewalk: { name: 'Səki', group: 'Səki və yollar', size: [1, 0.15, 1], resizable: true },
  driveway: { name: 'Maşın girişi / çıxışı', group: 'Səki və yollar', size: [1, 0.1, 1], resizable: true },
  parkingSpot: { name: 'Parkovka yeri', group: 'Səki və yollar', size: [2.5, 0.05, 5] },
  lawn: { name: 'Çəmən sahəsi', group: 'Yaşıllıq', size: [1, 0.08, 1], resizable: true },
  tree: { name: 'Ağac', group: 'Yaşıllıq', size: [4.4, 7.5, 4.4] },
  conifer: { name: 'İynəyarpaqlı ağac', group: 'Yaşıllıq', size: [3.4, 8, 3.4] },
  shrub: { name: 'Kol', group: 'Yaşıllıq', size: [1.8, 1.2, 1.8] },
  bench: { name: 'Skamya', group: 'Ərazi əşyaları', size: [1.9, 0.9, 0.7] },
  trashBin: { name: 'Zibil qutusu', group: 'Ərazi əşyaları', size: [0.6, 1.0, 0.6] },
  bollard: { name: 'Dirəkcik', group: 'Ərazi əşyaları', size: [0.3, 0.9, 0.3] },
  fence: { name: 'Hasar', group: 'Ərazi əşyaları', size: [1, 1.8, 0.12], resizable: true },
  gate: { name: 'Darvaza', group: 'Ərazi əşyaları', size: [6, 2.2, 0.3] },
  flagPole: { name: 'Bayraq dirəyi', group: 'Ərazi əşyaları', size: [0.5, 12, 0.5] },
  car: { name: 'Avtomobil', group: 'Ərazi əşyaları', size: [4.5, 1.5, 1.9] },
  streetLamp: { name: 'Küçə fənəri', group: 'İşıqlandırma', size: [0.5, 7, 1.8], powered: true },
  barrier: { name: 'Şlaqbaum', group: 'Parkinq və təhlükəsizlik', size: [4.2, 1.2, 0.5], powered: true },
  siteDevice: { name: 'Ərazi cihazı', group: 'Ərazi cihazları', size: [0.8, 1.6, 0.8], powered: true },
  parkingRamp: { name: 'Parkinq rampası (−1-ə)', group: 'Parkinq və təhlükəsizlik', size: [1, 1.0, 1], resizable: true }
};

export function siteTypeInfo(type) { return SITE_OBJECT_TYPES[type] || { name: type, group: 'Digər', size: [1, 1, 1] }; }

/* Defolt ərazi — əvvəlki prosedur ərazinin (building.js buildSite) eyni toxumla model obyektlərinə köçürülməsi.
   Beləcə görünüş dəyişmir, amma hər obyekt seçilir, köçürülür və silinir. */
export function createDefaultSiteObjects(dimensions, createId) {
  const { width, depth, floorHeight } = dimensions;
  const objects = [];
  const add = (type, x, z, extra = {}) => objects.push({ id: createId('site'), type, x: round(x), z: round(z), rotation: round(extra.rotation || 0), scale: round(extra.scale || 1), ...extra.fields });
  const plazaWidth = width + 30;
  const plazaDepth = depth + 34;
  const plazaCenterZ = 4;
  const stairWidth = 14;
  add('plaza', 0, plazaCenterZ, { fields: { props: { width: plazaWidth, depth: plazaDepth } } });
  const roadZ = plazaCenterZ + plazaDepth / 2 + 9;
  add('road', 0, roadZ, { fields: { props: { width: 600, depth: 14 } } });
  /* elyaro W1-3: yaşıllıq seyrək və statikdir — binadan uzaqda bir neçə ağac (createSparseGreenery) */
  objects.push(...createSparseGreenery(dimensions, createId));
  /* Yol boyu fənərlər adətən şəhərin xəttindədir; meydança fənərləri binanın şəbəkəsindədir */
  for (let x = -plazaWidth / 2; x <= plazaWidth / 2; x += 12) { add('streetLamp', x, roadZ - 7.8, { rotation: -Math.PI / 2, fields: { powerSource: 'city', catalogId: 'street-lamp-led' } }); }
  for (const x of [-plazaWidth / 2 + 1.5, plazaWidth / 2 - 1.5]) {
    for (let z = plazaCenterZ - plazaDepth / 2 + 4; z < plazaCenterZ + plazaDepth / 2 - 4; z += 12) {
      add('streetLamp', x, z, { rotation: x < 0 ? 0 : Math.PI, fields: { powerSource: 'building', catalogId: 'street-lamp-led' } });
    }
  }
  for (const x of [-stairWidth / 2 - 6, stairWidth / 2 + 6]) { add('bench', x, depth / 2 + 9); }
  for (let x = -stairWidth / 2; x <= stairWidth / 2; x += 2.3) { add('bollard', x, plazaCenterZ + plazaDepth / 2 - 0.6); }
  for (const x of [-4, 0, 4]) { add('flagPole', x - plazaWidth / 2 + 10, plazaCenterZ + plazaDepth / 2 - 4); }
  const carColors = ['#d8dde3', '#20252c', '#7b1e24', '#2c4f7c', '#9aa1a8', '#efefef'];
  for (let carIndex = 0; carIndex < 9; carIndex += 1) {
    const x = -plazaWidth / 2 - 10 - carIndex * 6.2 + (carIndex > 4 ? plazaWidth + 26 + 4 * 6.2 : 0);
    add('car', x, roadZ - 4.2, { fields: { props: { color: carColors[carIndex % carColors.length] } } });
  }
  void floorHeight;
  return objects;
}

function round(value) { return Math.round(value * 1000) / 1000; }

/* Seyrək yaşıllıq (versiya 2): meydançanın iki küncündə 2 ağac, binadan 25–90 m uzaqda halqa boyu 10 ağac
   və arxa tərəfdə 6 kol. Animasiya yoxdur; toxum sabitdir, görünüş hər dəfə eynidir. */
export const SITE_GREENERY_VERSION = 2;
export const GREENERY_TYPES = new Set(['tree', 'conifer', 'shrub']);
export function createSparseGreenery(dimensions, createId) {
  const { width, depth } = dimensions;
  const objects = [];
  const add = (type, x, z, extra = {}) => objects.push({ id: createId('site'), type, x: round(x), z: round(z), rotation: round(extra.rotation || 0), scale: round(extra.scale || 1) });
  const plazaWidth = width + 30;
  const plazaDepth = depth + 34;
  const plazaCenterZ = 4;
  const roadZ = plazaCenterZ + plazaDepth / 2 + 9;
  let seed = 11;
  function random() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  for (const x of [-plazaWidth / 2 + 3, plazaWidth / 2 - 3]) { add('tree', x, plazaCenterZ + plazaDepth / 2 - 2, { rotation: random() * 6, scale: 0.9 }); }
  const ringCount = 10;
  for (let index = 0; index < ringCount; index += 1) {
    const angle = Math.PI * 1.05 + (index / (ringCount - 1)) * Math.PI * 0.9 + (random() - 0.5) * 0.18;
    const distance = 25 + random() * 65;
    const x = Math.cos(angle) * (plazaWidth / 2 + distance);
    const z = plazaCenterZ + Math.sin(angle) * (plazaDepth / 2 + distance);
    if (Math.abs(z - roadZ) < 12) { continue; }
    add(random() > 0.55 ? 'conifer' : 'tree', x, z, { rotation: random() * 6, scale: 0.85 + random() * 0.4 });
  }
  for (let index = 0; index < 6; index += 1) {
    add('shrub', (index - 2.5) * (plazaWidth / 6), plazaCenterZ - plazaDepth / 2 - 6 - random() * 6, { rotation: random() * 6 });
  }
  return objects;
}
