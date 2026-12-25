/* Avadanlıq kataloqunun aşağı poliqonlu 3D modelləri (instanced). Hər model döşəmə/divar/tavan bağlama nöqtəsinə görə qurulub:
   floor/desk — dibi y = 0; wall — arxası z = 0 divara söykənir, +z otağa baxır; ceiling — üstü y = 0 (tavandan asılır). */
import * as THREE from 'three';
import { furnitureKinds, boxPart, cylinderPart, merge, materials } from './assets.js';

function standard(color, roughness = 0.6, metalness = 0.1, extra = {}) { return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }); }
const white = standard('#eef0f2', 0.45, 0.1);
const darkPlastic = standard('#23272d', 0.5, 0.2);
const steel = standard('#c3cad3', 0.35, 0.7);

export const deviceKinds = {
  splitIndoor: { geometry: merge([boxPart(0.9, 0.3, 0.22, 0, 0, 0.11), boxPart(0.7, 0.03, 0.02, 0, -0.1, 0.225)]), material: white },
  cassette: { geometry: merge([boxPart(0.84, 0.05, 0.84, 0, -0.025, 0), boxPart(0.6, 0.02, 0.6, 0, -0.06, 0)]), material: white },
  heaterPanel: { geometry: merge(Array.from({ length: 9 }, (_, index) => boxPart(0.07, 0.6, 0.12, -0.32 + index * 0.08, 0.4, 0.08))), material: standard('#f1f1ee', 0.4, 0.2) },
  pcTower: { geometry: boxPart(0.2, 0.42, 0.42, 0, 0.21, 0), material: darkPlastic },
  laptop: { geometry: merge([boxPart(0.34, 0.02, 0.24, 0, 0.76, 0), boxPart(0.34, 0.22, 0.01, 0, 0.87, -0.12)]), material: standard('#9aa3ad', 0.4, 0.5) },
  printer: { geometry: merge([boxPart(0.42, 0.3, 0.38, 0, 0.75 + 0.15, 0), boxPart(0.6, 0.73, 0.5, 0, 0.365, 0)]), material: standard('#d9dcdf', 0.5, 0.1) },
  ups: { geometry: boxPart(0.44, 0.9, 0.7, 0, 0.45, 0), material: darkPlastic },
  networkSwitch: { geometry: merge([boxPart(0.6, 0.9, 0.08, 0, 1.4, 0.04)]), material: standard('#2e3a48', 0.5, 0.4) },
  ledPanel: { geometry: boxPart(0.6, 0.03, 0.6, 0, -0.015, 0), material: materials.lightEmitter, colored: true },
  downlight: { geometry: cylinderPart(0.1, 0.1, 0.04, 0, -0.02, 0, 12), material: materials.lightEmitter, colored: true },
  batten: { geometry: boxPart(1.2, 0.06, 0.1, 0, -0.03, 0), material: materials.lightEmitter, colored: true },
  floodLight: { geometry: merge([boxPart(0.3, 0.22, 0.12, 0, 0, 0.1)]), material: materials.lightEmitter, colored: true },
  exitSign: { geometry: boxPart(0.36, 0.16, 0.04, 0, 2.3, 0.02), material: new THREE.MeshStandardMaterial({ color: '#0b3d1c', emissive: '#22d36b', emissiveIntensity: 1.6 }) },
  fridge: { geometry: boxPart(0.6, 1.8, 0.65, 0, 0.9, 0), material: standard('#e8eaec', 0.35, 0.3) },
  coffeeMachine: { geometry: merge([boxPart(0.24, 0.35, 0.43, 0, 0.75 + 0.175, 0)]), material: darkPlastic },
  microwave: { geometry: boxPart(0.48, 0.28, 0.36, 0, 0.75 + 0.14, 0), material: standard('#d0d3d6', 0.4, 0.4) },
  kettle: { geometry: cylinderPart(0.08, 0.09, 0.24, 0, 0.75 + 0.12, 0, 12), material: steel },
  waterCooler: { geometry: merge([boxPart(0.32, 1.0, 0.34, 0, 0.5, 0), cylinderPart(0.13, 0.13, 0.4, 0, 1.2, 0, 14)]), material: standard('#dfe8f0', 0.4, 0.1) },
  tvScreen: { geometry: boxPart(1.23, 0.71, 0.05, 0, 1.6, 0.03), material: new THREE.MeshStandardMaterial({ color: '#0b1a2a', emissive: '#3b6fb0', emissiveIntensity: 0.5, roughness: 0.3 }) },
  projector: { geometry: merge([boxPart(0.3, 0.1, 0.24, 0, -0.35, 0), cylinderPart(0.02, 0.02, 0.3, 0, -0.15, 0, 6)]), material: white },
  liftMachine: { geometry: boxPart(1.0, 1.2, 0.8, 0, 0.6, 0), material: standard('#5d6a78', 0.5, 0.5) },
  handDryer: { geometry: boxPart(0.28, 0.42, 0.2, 0, 1.2, 0.1), material: white },
  waterHeater: { geometry: cylinderPart(0.24, 0.24, 0.8, 0, 1.4, 0.26, 16), material: white },
  exhaustFan: { geometry: merge([cylinderPart(0.55, 0.55, 0.8, 0, 0.55, 0, 16, 0, Math.PI / 2), boxPart(0.9, 0.12, 0.9, 0, 0.06, 0)]), material: standard('#8b949e', 0.4, 0.6) },
  sensor: { geometry: cylinderPart(0.06, 0.06, 0.03, 0, 0, 0, 10), material: white },
  firePanel: { geometry: boxPart(0.4, 0.5, 0.12, 0, 1.5, 0.06), material: standard('#c62828', 0.5, 0.2) },
  turnstile: { geometry: merge([boxPart(0.25, 1.0, 1.2, 0, 0.5, 0), boxPart(0.6, 0.04, 0.04, 0.4, 0.9, 0)]), material: steel },
  cctv: { geometry: merge([boxPart(0.1, 0.1, 0.24, 0, 2.6, 0.18), boxPart(0.04, 0.04, 0.12, 0, 2.66, 0.06)]), material: white },
  evCharger: { geometry: merge([boxPart(0.3, 1.4, 0.22, 0, 0.7, 0), boxPart(0.24, 0.3, 0.02, 0, 1.15, 0.12)]), material: standard('#1f7a4d', 0.4, 0.3) },
  socketPlate: { geometry: boxPart(0.09, 0.09, 0.02, 0, 0.3, 0.01), material: white },
  extensionStrip: { geometry: boxPart(0.32, 0.04, 0.06, 0, 0.02, 0), material: white },
  xray: { geometry: merge([boxPart(2.2, 1.3, 0.9, 0, 0.65, 0), boxPart(3.2, 0.1, 0.6, 0, 0.75, 0)]), material: standard('#9fb1c1', 0.4, 0.4) },
  /* Kataloq ikonunun 3D yoxdursa — kiçik qutu */
  genericDevice: { geometry: boxPart(0.4, 0.4, 0.4, 0, 0.2, 0), material: standard('#9aa3ad', 0.5, 0.3) }
};
Object.assign(furnitureKinds, deviceKinds);

/* Bağlama nöqtəsinə görə cihazın ölçüsü (seçim qutusu və yerləşdirmə üçün) */
export const MOUNT_SIZES = { floor: [0.8, 1.2, 0.8], desk: [0.5, 0.5, 0.5], wall: [0.8, 0.6, 0.35], ceiling: [0.7, 0.2, 0.7], site: [0.8, 1.6, 0.8] };
