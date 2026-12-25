/* Materiallar və mebel/avadanlıq həndəsələri. Hər növ bir dəfə yaradılır, səhnədə InstancedMesh ilə təkrarlanır. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function boxPart(width, height, depth, x, y, z) {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  geometry.translate(x, y, z);
  return geometry;
}
export function cylinderPart(radiusTop, radiusBottom, height, x, y, z, segments, rotateX, rotateZ) {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments || 16);
  if (rotateX) { geometry.rotateX(rotateX); }
  if (rotateZ) { geometry.rotateZ(rotateZ); }
  geometry.translate(x, y, z);
  return geometry;
}
export function merge(parts) {
  const prepared = parts.map((geometry) => (geometry.index ? geometry.toNonIndexed() : geometry));
  return mergeGeometries(prepared, false);
}

function standard(color, roughness, metalness, extra) {
  return new THREE.MeshStandardMaterial({ color, roughness: roughness ?? 0.7, metalness: metalness ?? 0, ...(extra || {}) });
}

export const materials = {
  concrete: standard('#7d828a', 0.92),
  slabEdge: standard('#b9bec5', 0.45, 0.35),
  spandrel: standard('#2b3340', 0.4, 0.55),
  wall: standard('#cfcac1', 0.9),
  coreWall: standard('#b9bcc2', 0.85),
  glass: new THREE.MeshPhysicalMaterial({ color: '#a9c8e4', roughness: 0.04, metalness: 0.15, transparent: true, opacity: 0.3,
    envMapIntensity: 1.4, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide, depthWrite: false, forceSinglePass: true }),
  /* PERF-6: forceSinglePass — iki üzlü şəffaf şüşə iki dəfə yox, bir dəfə çəkilir (Iris Xe-də şüşə ~6,6 ms/kadr aparırdı, təxminən yarısı qənaət) */
  interiorGlass: new THREE.MeshPhysicalMaterial({ color: '#cfe3f2', roughness: 0.05, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
  mullion: standard('#262c35', 0.32, 0.85),
  fin: standard('#c8ccd2', 0.4, 0.6),
  basementWall: standard('#7d8188', 0.95),
  stone: standard('#c9c2b4', 0.75),
  parapet: standard('#a9adb3', 0.7, 0.1),
  roofDeck: standard('#545b64', 0.95),
  door: standard('#8c6a4a', 0.55),
  metalDoor: standard('#9aa3ad', 0.3, 0.85),
  liftCabin: standard('#d6dbe1', 0.25, 0.9),
  stairs: standard('#bfc3c8', 0.8),
  railing: standard('#30353d', 0.4, 0.8),
  canopy: standard('#e8eaed', 0.35, 0.4),
  /* İşıq panelləri və pəncərə "işığı": rəng instanceColor ilə hər otaq üçün ayrıca */
  lightEmitter: new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: true }),
  windowLight: new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: true, side: THREE.DoubleSide })
};

const tableWood = standard('#b39470', 0.55);
const darkPlastic = standard('#2a2f37', 0.65);
const steel = standard('#c3cad3', 0.32, 0.75);
const darkSteel = standard('#3a4048', 0.45, 0.7);

/* Ölçülər metrlədir, y=0 döşəmədir */
/* Bayraqlar: Azərbaycan, PARTNER və elyaro (enerji). Teksturalar kanvasda çəkilir (şəkil faylı və şəbəkə sorğusu yoxdur).
   PARTNER bayrağı: şirkətin indiki loqosu (üçrəngli alov + PARTNER), partner.az saytının başlığındakı tünd fon variantı
   (brand/partners/partner-logo-on-dark.png), tünd göy parçada. Parça 1,8 × 1,1 m-dir, kanvas da bu nisbətdədir. */
const FLAG_WIDTH = 360;
const FLAG_HEIGHT = 220;
function flagTexture(draw) {
  if (typeof document === 'undefined') { return null; }
  const canvas = document.createElement('canvas');
  canvas.width = FLAG_WIDTH;
  canvas.height = FLAG_HEIGHT;
  const context = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  /* Şəkil (loqo) gec yüklənəndə parça yenidən çəkilir */
  const repaint = () => { draw(context, FLAG_WIDTH, FLAG_HEIGHT, null); texture.needsUpdate = true; };
  draw(context, FLAG_WIDTH, FLAG_HEIGHT, repaint);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
function drawStar(context, centerX, centerY, outer, inner, points) {
  context.beginPath();
  for (let index = 0; index < points * 2; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (index * Math.PI) / points;
    context.lineTo(centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle));
  }
  context.closePath();
  context.fill();
}
function drawAzerbaijanFlag(context, width, height) {
  const stripe = height / 3;
  context.fillStyle = '#00B5E2'; context.fillRect(0, 0, width, stripe);
  context.fillStyle = '#EF3340'; context.fillRect(0, stripe, width, stripe);
  context.fillStyle = '#509E2F'; context.fillRect(0, stripe * 2, width, height - stripe * 2);
  const centerX = width / 2;
  const centerY = height / 2;
  const radius = stripe * 0.36;
  context.fillStyle = '#FFFFFF';
  context.beginPath(); context.arc(centerX - radius * 0.18, centerY, radius, 0, Math.PI * 2); context.fill();
  context.fillStyle = '#EF3340';
  context.beginPath(); context.arc(centerX + radius * 0.07, centerY, radius * 0.8, 0, Math.PI * 2); context.fill();
  context.fillStyle = '#FFFFFF';
  drawStar(context, centerX + radius * 0.95, centerY, radius * 0.42, radius * 0.18, 8);
}
const PARTNER_LOGO_URL = new URL('../brand/partners/partner-logo-on-dark.png', import.meta.url).href;
let partnerLogo = null;
function drawPartnerFlag(context, width, height, repaint) {
  context.fillStyle = '#0A2E63'; context.fillRect(0, 0, width, height);
  if (false) { partnerLogo = new Image(); partnerLogo.src = PARTNER_LOGO_URL; }
  if (partnerLogo && partnerLogo.complete && partnerLogo.naturalWidth) {
    const logoWidth = width * 0.84;
    const logoHeight = logoWidth * partnerLogo.naturalHeight / partnerLogo.naturalWidth;
    context.drawImage(partnerLogo, (width - logoWidth) / 2, (height - logoHeight) / 2, logoWidth, logoHeight);
  } else if (partnerLogo && repaint) {
    partnerLogo.addEventListener('load', repaint, { once: true });
  }
}
function roundedBar(context, x, y, width, height, skew, gradient) {
  const radius = height / 2;
  context.save();
  context.transform(1, 0, -skew, 1, skew * (y + height), 0);
  context.fillStyle = gradient;
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
  context.fill();
  context.restore();
}
function drawEnergyFlag(context, width, height) {
  context.fillStyle = '#E4EBEE'; context.fillRect(0, 0, width, height);
  const bars = [['#12B886', '#22D3B0', 62, 46, 92], ['#8BE33A', '#3DCB55', 40, 86, 86], ['#1D63E0', '#3B8EFF', 50, 126, 92]];
  for (const [from, to, x, y, barWidth] of bars) {
    const gradient = context.createLinearGradient(x, 0, x + barWidth, 0);
    gradient.addColorStop(0, from); gradient.addColorStop(1, to);
    roundedBar(context, x, y, barWidth, 30, 0.25, gradient);
  }
  context.fillStyle = '#0D4A3B';
  context.textAlign = 'left';
  context.textBaseline = 'alphabetic';
  context.font = '700 62px Inter, "Segoe UI", Arial, sans-serif';
  context.fillText('Elyaro', 168, 118);
  context.fillStyle = '#0E7A52';
  context.font = '600 26px Inter, "Segoe UI", Arial, sans-serif';
  context.fillText('ENERGY', 172, 152);
}
function flagMaterial(draw) {
  /* toneMapped: false — bayraq rəngləri ACES tonunda solğunlaşmasın (işıq yenə təsir edir) */
  return new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0, map: flagTexture(draw), toneMapped: false });
}
const flagClothGeometry = boxPart(1.8, 1.1, 0.02, 0.95, 11.2, 0);
export const FLAG_KINDS = ['flagClothAzerbaijan', 'flagClothPartner', 'flagClothEnergy'];

export const furnitureKinds = {
  desk: { geometry: merge([boxPart(1.4, 0.04, 0.72, 0, 0.74, 0), boxPart(0.04, 0.72, 0.66, -0.66, 0.36, 0), boxPart(0.04, 0.72, 0.66, 0.66, 0.36, 0), boxPart(1.3, 0.4, 0.02, 0, 0.5, -0.33)]), material: tableWood },
  deskDivider: { geometry: boxPart(1.4, 0.4, 0.03, 0, 0.96, -0.37), material: standard('#7c8a99', 0.9) },
  chair: { geometry: merge([boxPart(0.48, 0.07, 0.46, 0, 0.47, 0), boxPart(0.46, 0.5, 0.06, 0, 0.78, 0.22), cylinderPart(0.03, 0.03, 0.4, 0, 0.24, 0, 8), cylinderPart(0.26, 0.26, 0.04, 0, 0.03, 0, 10)]), material: darkPlastic },
  monitor: { geometry: merge([boxPart(0.56, 0.34, 0.03, 0, 1.08, 0), boxPart(0.05, 0.22, 0.05, 0, 0.86, 0.02), boxPart(0.22, 0.02, 0.16, 0, 0.77, 0.02)]), material: standard('#15181d', 0.4, 0.4) },
  screen: { geometry: boxPart(0.52, 0.3, 0.005, 0, 1.08, -0.017), material: new THREE.MeshStandardMaterial({ color: '#0b1a2a', emissive: '#5a9cf0', emissiveIntensity: 0.9 }) },
  meetingTable: { geometry: merge([boxPart(1, 0.05, 1, 0, 0.74, 0), boxPart(0.5, 0.7, 0.3, 0, 0.36, 0)]), material: standard('#6d4f37', 0.4) },
  roundTable: { geometry: merge([cylinderPart(0.6, 0.6, 0.04, 0, 0.74, 0, 20), cylinderPart(0.05, 0.05, 0.72, 0, 0.36, 0, 8), cylinderPart(0.3, 0.3, 0.03, 0, 0.02, 0, 12)]), material: standard('#e3ddd2', 0.5) },
  counter: { geometry: merge([boxPart(1, 0.9, 1, 0, 0.45, 0), boxPart(1.02, 0.04, 1.04, 0, 0.92, 0)]), material: steel },
  sofa: { geometry: merge([boxPart(2, 0.42, 0.85, 0, 0.21, 0), boxPart(2, 0.45, 0.2, 0, 0.62, 0.33), boxPart(0.2, 0.25, 0.85, -0.9, 0.55, 0), boxPart(0.2, 0.25, 0.85, 0.9, 0.55, 0)]), material: standard('#46607a', 0.9) },
  reception: { geometry: merge([boxPart(1, 1.1, 1, 0, 0.55, 0), boxPart(1.04, 0.05, 1.04, 0, 1.12, 0)]), material: standard('#ece6da', 0.35) },
  pot: { geometry: cylinderPart(0.22, 0.17, 0.45, 0, 0.22, 0, 12), material: standard('#5d4b3c', 0.8) },
  foliage: { geometry: (() => { const geometry = new THREE.IcosahedronGeometry(0.45, 1); geometry.translate(0, 0.95, 0); return geometry; })(), material: standard('#4a9a58', 0.9, 0, { flatShading: true }) },
  bookshelf: { geometry: merge([boxPart(1.8, 2.0, 0.4, 0, 1.0, 0)]), material: standard('#8a7258', 0.8) },
  serverRack: { geometry: merge([boxPart(0.6, 2.1, 1.05, 0, 1.05, 0), boxPart(0.56, 1.9, 0.02, 0, 1.08, -0.53)]), material: standard('#16191e', 0.45, 0.6) },
  rackLeds: { geometry: merge([boxPart(0.04, 1.7, 0.01, -0.2, 1.1, -0.545), boxPart(0.02, 1.7, 0.01, 0.0, 1.1, -0.545), boxPart(0.04, 1.7, 0.01, 0.2, 1.1, -0.545)]), material: new THREE.MeshStandardMaterial({ color: '#0b2a14', emissive: '#3ee07f', emissiveIntensity: 2.0 }) },
  crac: { geometry: boxPart(1.8, 2.0, 0.9, 0, 1.0, 0), material: standard('#dfe3e8', 0.4, 0.3) },
  chillerBody: { geometry: merge([boxPart(5, 1.9, 2.3, 0, 1.05, 0), boxPart(5.1, 0.12, 2.4, 0, 0.06, 0), boxPart(5.05, 0.05, 2.35, 0, 2.02, 0)]), material: standard('#cfd5dc', 0.35, 0.7) },
  chillerGrille: { geometry: merge([boxPart(4.6, 1.3, 0.04, 0, 1.05, 1.17), boxPart(4.6, 1.3, 0.04, 0, 1.05, -1.17)]), material: darkSteel },
  fanRing: { geometry: (() => { const geometry = new THREE.TorusGeometry(0.82, 0.07, 8, 32); geometry.rotateX(Math.PI / 2); return geometry; })(), material: darkSteel },
  ahuBody: { geometry: merge([boxPart(7, 2.1, 2.2, 0, 1.05, 0), boxPart(0.25, 2.2, 2.3, -2, 1.1, 0), boxPart(0.25, 2.2, 2.3, 1.2, 1.1, 0)]), material: standard('#b4bcc6', 0.4, 0.6) },
  ductRun: { geometry: boxPart(1, 0.8, 1, 0, 0, 0), material: standard('#dde3ea', 0.28, 0.85) },
  ductRound: { geometry: cylinderPart(0.42, 0.42, 1, 0, 0, 0, 16, 0, Math.PI / 2), material: standard('#dde3ea', 0.28, 0.85) },
  boiler: { geometry: merge([cylinderPart(0.85, 0.85, 2.3, 0, 1.15, 0, 24), cylinderPart(0.9, 0.9, 0.1, 0, 2.32, 0, 24), cylinderPart(0.14, 0.14, 1.4, 0, 3.0, 0, 10)]), material: standard('#b5452f', 0.4, 0.5) },
  burner: { geometry: boxPart(0.5, 0.5, 0.6, 0, 0.6, 0.95), material: darkSteel },
  flame: { geometry: boxPart(0.3, 0.2, 0.02, 0, 0.6, 1.26), material: new THREE.MeshStandardMaterial({ color: '#331100', emissive: '#ff8a2a', emissiveIntensity: 2.5 }) },
  pipe: { geometry: cylinderPart(0.09, 0.09, 1, 0, 0, 0, 10, 0, Math.PI / 2), material: standard('#c99a3a', 0.35, 0.8) },
  pipeBlue: { geometry: cylinderPart(0.09, 0.09, 1, 0, 0, 0, 10, 0, Math.PI / 2), material: standard('#3b77c4', 0.35, 0.6) },
  pump: { geometry: merge([boxPart(0.9, 0.5, 0.5, 0, 0.25, 0), cylinderPart(0.22, 0.22, 0.6, 0.6, 0.35, 0, 12, 0, Math.PI / 2)]), material: standard('#2f6fb5', 0.4, 0.6) },
  electricalCabinet: { geometry: merge([boxPart(0.8, 2.0, 0.6, 0, 1.0, 0), boxPart(0.02, 1.8, 0.02, 0, 1.0, -0.31)]), material: standard('#9aa2a9', 0.45, 0.55) },
  cabinetLed: { geometry: merge([boxPart(0.06, 0.06, 0.01, -0.25, 1.75, -0.305), boxPart(0.06, 0.06, 0.01, -0.12, 1.75, -0.305)]), material: new THREE.MeshStandardMaterial({ color: '#102010', emissive: '#7dff7a', emissiveIntensity: 2.2 }) },
  shelf: { geometry: merge([boxPart(2.4, 0.04, 0.6, 0, 0.3, 0), boxPart(2.4, 0.04, 0.6, 0, 1.0, 0), boxPart(2.4, 0.04, 0.6, 0, 1.7, 0), boxPart(0.05, 2.1, 0.6, -1.18, 1.05, 0), boxPart(0.05, 2.1, 0.6, 1.18, 1.05, 0), boxPart(2.2, 0.35, 0.5, 0, 0.5, 0), boxPart(1.6, 0.4, 0.5, -0.3, 1.22, 0)]), material: standard('#7d6e5a', 0.85) },
  ceilingLight: { geometry: boxPart(1.2, 0.04, 0.3, 0, 0, 0), material: materials.lightEmitter, colored: true },
  doorLeaf: { geometry: boxPart(1.0, 2.15, 0.05, 0, 1.075, 0), material: materials.door },
  stairStep: { geometry: boxPart(1, 0.17, 0.3, 0, 0, 0), material: materials.stairs },
  /* Ətraf mühit */
  treeTrunk: { geometry: cylinderPart(0.15, 0.24, 2.4, 0, 1.2, 0, 8), material: standard('#5b4636', 0.9) },
  treeCrown: { geometry: (() => { const geometry = new THREE.IcosahedronGeometry(1.8, 1); geometry.scale(1, 1.2, 1); geometry.translate(0, 3.8, 0); return geometry; })(), material: standard('#3f7a46', 0.95, 0, { flatShading: true }) },
  treeCone: { geometry: (() => { const geometry = new THREE.ConeGeometry(1.4, 4.2, 8); geometry.translate(0, 4.2, 0); return geometry; })(), material: standard('#2f6a3c', 0.95, 0, { flatShading: true }) },
  shrub: { geometry: (() => { const geometry = new THREE.IcosahedronGeometry(0.7, 1); geometry.scale(1.3, 0.7, 1); geometry.translate(0, 0.45, 0); return geometry; })(), material: standard('#4b8a4c', 0.95, 0, { flatShading: true }) },
  lampPost: { geometry: merge([cylinderPart(0.07, 0.09, 5, 0, 2.5, 0, 8), boxPart(1.0, 0.08, 0.22, 0.4, 5, 0)]), material: standard('#30363e', 0.5, 0.7) },
  lampHead: { geometry: boxPart(0.55, 0.04, 0.16, 0.6, 4.95, 0), material: materials.lightEmitter, colored: true },
  bench: { geometry: merge([boxPart(1.8, 0.06, 0.45, 0, 0.45, 0), boxPart(1.8, 0.4, 0.05, 0, 0.7, 0.2), boxPart(0.06, 0.45, 0.4, -0.8, 0.22, 0), boxPart(0.06, 0.45, 0.4, 0.8, 0.22, 0)]), material: standard('#8a6a48', 0.7) },
  carBody: { geometry: merge([boxPart(4.3, 0.7, 1.8, 0, 0.55, 0), boxPart(2.3, 0.6, 1.6, -0.2, 1.15, 0)]), material: standard('#ffffff', 0.35, 0.6), colored: true },
  carWheels: { geometry: merge([cylinderPart(0.33, 0.33, 1.85, 1.35, 0.33, 0, 12, Math.PI / 2), cylinderPart(0.33, 0.33, 1.85, -1.35, 0.33, 0, 12, Math.PI / 2)]), material: standard('#16181b', 0.8) },
  bollard: { geometry: cylinderPart(0.12, 0.12, 0.9, 0, 0.45, 0, 10), material: standard('#3a4048', 0.5, 0.6) },
  flagPole: { geometry: cylinderPart(0.06, 0.08, 12, 0, 6, 0, 8), material: steel },
  /* Dam avadanlığı */
  roofFanBase: { geometry: merge([cylinderPart(0.6, 0.7, 0.8, 0, 0.4, 0, 16), cylinderPart(0.75, 0.75, 0.08, 0, 0.84, 0, 16)]), material: steel },
  waterTank: { geometry: merge([cylinderPart(1.4, 1.4, 2.6, 0, 1.5, 0, 24), boxPart(2.6, 0.2, 2.6, 0, 0.1, 0)]), material: standard('#d2d6db', 0.4, 0.5) },
  antenna: { geometry: merge([cylinderPart(0.05, 0.08, 7, 0, 3.5, 0, 6), boxPart(0.9, 0.05, 0.05, 0, 5.5, 0), boxPart(0.6, 0.05, 0.05, 0, 6.3, 0)]), material: darkSteel },
  skylight: { geometry: merge([boxPart(3, 0.5, 2, 0, 0.25, 0)]), material: materials.interiorGlass },
  /* Ərazi əşyaları (Mərhələ 2) */
  trashBin: { geometry: merge([cylinderPart(0.26, 0.22, 0.9, 0, 0.45, 0, 12), cylinderPart(0.28, 0.28, 0.06, 0, 0.92, 0, 12)]), material: standard('#2f5d3a', 0.6, 0.3) },
  flagCloth: { geometry: boxPart(1.8, 1.1, 0.02, 0.95, 11.2, 0), material: standard('#1f63c6', 0.8) },
  flagClothAzerbaijan: { geometry: flagClothGeometry, material: flagMaterial(drawAzerbaijanFlag) },
  flagClothPartner: { geometry: flagClothGeometry, material: flagMaterial(drawPartnerFlag) },
  flagClothEnergy: { geometry: flagClothGeometry, material: flagMaterial(drawEnergyFlag) },
  fencePost: { geometry: boxPart(0.08, 1.8, 0.08, 0, 0.9, 0), material: standard('#3a4048', 0.5, 0.6) },
  fencePanel: { geometry: merge([boxPart(1, 0.05, 0.03, 0, 1.6, 0), boxPart(1, 0.05, 0.03, 0, 0.3, 0), boxPart(0.03, 1.3, 0.02, -0.375, 0.95, 0), boxPart(0.03, 1.3, 0.02, -0.125, 0.95, 0), boxPart(0.03, 1.3, 0.02, 0.125, 0.95, 0), boxPart(0.03, 1.3, 0.02, 0.375, 0.95, 0)]), material: standard('#4a525c', 0.5, 0.6) },
  gate: { geometry: merge([boxPart(0.2, 2.4, 0.2, -3.05, 1.2, 0), boxPart(0.2, 2.4, 0.2, 3.05, 1.2, 0), boxPart(5.9, 0.08, 0.05, 0, 2.0, 0), boxPart(5.9, 0.08, 0.05, 0, 0.3, 0), ...Array.from({ length: 15 }, (_, index) => boxPart(0.04, 1.7, 0.04, -2.8 + index * 0.4, 1.15, 0))]), material: standard('#30363e', 0.45, 0.7) },
  barrierBox: { geometry: boxPart(0.4, 1.0, 0.35, -2.0, 0.5, 0), material: standard('#d8dde3', 0.4, 0.4) },
  barrierArm: { geometry: merge([boxPart(3.8, 0.08, 0.08, 0, 0.95, 0)]), material: standard('#e8463a', 0.5), colored: true },
  parkingLine: { geometry: boxPart(1, 0.01, 0.12, 0, 0.005, 0), material: standard('#f2f2ea', 0.6) },
  parkingColumn: { geometry: boxPart(0.6, 1, 0.6, 0, 0.5, 0), material: standard('#b9bcc2', 0.85) },
  jetFan: { geometry: merge([cylinderPart(0.32, 0.32, 1.6, 0, 0, 0, 14, 0, Math.PI / 2), boxPart(0.3, 0.18, 0.5, 0, 0.36, 0)]), material: standard('#9aa3ad', 0.4, 0.6) },
  rampRail: { geometry: boxPart(1, 0.05, 0.05, 0, 1.0, 0), material: steel },
  airCurtain: { geometry: boxPart(1.8, 0.28, 0.32, 0, 0, 0), material: standard('#e9ecef', 0.35, 0.4) }
};

/* Fırlanan fan pərləri (ayrıca obyekt kimi — sürəti anomaliyaya görə dəyişir) */
export const fanBladeGeometry = (() => {
  const blades = [];
  for (let bladeIndex = 0; bladeIndex < 5; bladeIndex += 1) {
    const blade = new THREE.BoxGeometry(0.72, 0.03, 0.2);
    blade.translate(0.38, 0, 0);
    blade.rotateY((bladeIndex / 5) * Math.PI * 2);
    blades.push(blade);
  }
  blades.push(new THREE.CylinderGeometry(0.12, 0.12, 0.1, 12));
  return merge(blades);
})();
export const fanBladeMaterial = standard('#1d2228', 0.5, 0.6);

/* Hissəciklər (istilik/soyutma israfı): qalxan, yumşaq parlayan nöqtələr */
export function createParticleMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, color: { value: new THREE.Color(color) }, intensity: { value: 1 }, height: { value: 2.6 }, pixelRatio: { value: 1 } },
    vertexShader: /* glsl */`
      uniform float time; uniform float height; uniform float pixelRatio;
      attribute float seed;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        float cycle = fract(seed + time * (0.08 + 0.06 * fract(seed * 7.3)));
        p.y += cycle * height;
        p.x += sin(time * 0.9 + seed * 40.0) * 0.25 * cycle;
        p.z += cos(time * 0.7 + seed * 23.0) * 0.25 * cycle;
        vAlpha = smoothstep(0.0, 0.15, cycle) * (1.0 - smoothstep(0.7, 1.0, cycle));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (26.0 + 18.0 * fract(seed * 3.1)) * pixelRatio / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 color; uniform float intensity;
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c);
        float a = smoothstep(0.5, 0.0, d) * vAlpha * intensity;
        gl_FragColor = vec4(color * (1.2 + intensity), a * 0.75);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
}

/* Anomaliya parıltısı: kənarlarda güclü, ortada şəffaf "enerji qabığı" (fresnel) */
export function createAlertShellMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, color: { value: new THREE.Color(color) }, strength: { value: 1 }, speed: { value: 1 } },
    vertexShader: /* glsl */`
      varying vec3 vNormal; varying vec3 vView; varying vec3 vLocal;
      void main() {
        vLocal = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float time; uniform vec3 color; uniform float strength; uniform float speed;
      varying vec3 vNormal; varying vec3 vView; varying vec3 vLocal;
      void main() {
        float fresnel = pow(1.0 - abs(dot(vNormal, vView)), 2.0);
        float pulse = 0.55 + 0.45 * sin(time * 3.2 * speed);
        float scan = 0.5 + 0.5 * sin(vLocal.y * 6.0 - time * 4.0 * speed);
        float alpha = (0.1 + fresnel * 0.6 + scan * 0.06) * strength * (0.6 + 0.4 * pulse);
        gl_FragColor = vec4(color * (1.0 + 1.6 * pulse * strength), clamp(alpha, 0.0, 0.85));
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
  });
}
