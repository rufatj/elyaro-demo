/* 3D binanın qurulması: mərtəbələr, fasad, interyer, nüvə (lift + pilləkən), giriş, dam, ətraf mühit və anomaliya effektləri.
   Hər mərtəbə ayrıca qrupdur — görünüş rejimləri (partlamış, mərtəbə) qrupları hamar hərəkət etdirir, səhnə yenidən qurulmur. */
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import {
  materials, furnitureKinds, boxPart, merge, fanBladeGeometry, fanBladeMaterial,
  createParticleMaterial, createAlertShellMaterial, FLAG_KINDS
} from './assets.js';
import { siteTypeInfo } from './site-types.js';
import { wallPieces } from './editor/plan.js';
import { MOUNT_SIZES } from './device-assets.js';
import { facadeLightCount } from './editor/loads.js';

const SLAB_THICKNESS = 0.32;
const WALL_THICKNESS = 0.14;
const INTERIOR_MARGIN = 0.9;
const MULLION_SPACING = 1.5;
/* Zona işarəsi = EHTİMAL olunan yer (sarı). Qırmızı yalnız ölçülmüş (sayğac) rəqəmlərdə, mavi simulyasiyada. */
const TIER_COLORS = { major: '#ffc400', minor: '#ffe08a' };
const EFFECT_COLORS = { heating: '#ff7a2a', cooling: '#5fd4ff', air: '#c4b5ff', light: '#ffd36b', none: '#ffc400' };

const temporaryObject = new THREE.Object3D();
const temporaryColor = new THREE.Color();
/* PERF-1: seçim (raycast) qutuları bir vahid kub həndəsəsini və bir görünməz materialı paylaşır, ölçü scale ilə verilir.
   visible = false olduğu üçün renderer onları heç gəzmir; r160 Raycaster visible-ə baxmır, klik və hover işləyir.
   Əvvəl ~5 000 ayrı həndəsə + material hər kadrda ~10 ms, hər yenidən qurulmada ~2 s GPU yükləməsi aparırdı. */
const PICK_GEOMETRY = new THREE.BoxGeometry(1, 1, 1);
const PICK_MATERIAL = new THREE.MeshBasicMaterial({ visible: false });
function makePickMesh(width, height, depth) {
  const pick = new THREE.Mesh(PICK_GEOMETRY, PICK_MATERIAL);
  pick.scale.set(width, height, depth);
  pick.visible = false;
  return pick;
}

import { layoutRoomsSquarified } from './layout.js';
export { layoutRoomsSquarified };

/* Bir neçə qutunu rəngləri ilə bir həndəsəyə birləşdirir (fasad çərçivəsi) */
const structureMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.08, envMapIntensity: 0.6 });
const facadeFrameMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55, envMapIntensity: 1.0 });
function mergeColored(parts) {
  const prepared = parts.map(({ geometry, color }) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const colorValue = new THREE.Color(color);
    const colors = new Float32Array(flat.attributes.position.count * 3);
    for (let index = 0; index < flat.attributes.position.count; index += 1) { colorValue.toArray(colors, index * 3); }
    flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    flat.deleteAttribute('uv');
    return flat;
  });
  return merge(prepared);
}

/* ---------- Instans toplayıcı ---------- */
function createCollector() { return {}; }
function addInstance(collector, kindName, x, y, z, rotationY, scaleX, scaleY, scaleZ, color) {
  if (!collector[kindName]) { collector[kindName] = { matrices: [], colors: [], roomIds: [] }; }
  temporaryObject.position.set(x, y, z);
  temporaryObject.rotation.set(0, rotationY || 0, 0);
  temporaryObject.scale.set(scaleX || 1, scaleY || 1, scaleZ || 1);
  temporaryObject.updateMatrix();
  collector[kindName].matrices.push(temporaryObject.matrix.clone());
  collector[kindName].colors.push(color || null);
  collector[kindName].roomIds.push(collector.currentRoomId || null);
  (collector[kindName].lightGroups = collector[kindName].lightGroups || []).push(collector.currentLightGroup || null);
}
/* Statik mebel "bişirilir": hər mərtəbədə bütün adi mebel 2 meshdə (tutqun + metal), rəng hər təpədə saxlanılır.
   Bu, yüzlərlə draw call-u 2-yə endirir (adi noutbukda FPS üçün əsas qazanc). Parlayan/rəngi dəyişən növlər instans qalır. */
const bakedMaterials = {
  matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.05, envMapIntensity: 0.6 }),
  metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.7, envMapIntensity: 1.0 })
};
const nonIndexedCache = new Map();
function isBakeable(kind) {
  const material = kind.material;
  if (kind.colored || !material || !material.isMeshStandardMaterial || material.transparent || material.map) { return false; }   /* teksturalı (bayraq) bişirilmir */
  return !(material.emissive && (material.emissive.r + material.emissive.g + material.emissive.b) > 0.01);
}
function bakeStatic(entries, targetGroup, castShadow) {
  const groups = { matte: [], metal: [] };
  for (const [kindName, entry] of entries) {
    const kind = furnitureKinds[kindName];
    groups[kind.material.metalness > 0.4 ? 'metal' : 'matte'].push([kind, entry]);
  }
  const normalMatrix = new THREE.Matrix3();
  const vector = new THREE.Vector3();
  for (const [groupName, items] of Object.entries(groups)) {
    let vertexCount = 0;
    for (const [kind, entry] of items) {
      if (!nonIndexedCache.has(kind)) { nonIndexedCache.set(kind, kind.geometry.index ? kind.geometry.toNonIndexed() : kind.geometry); }
      vertexCount += nonIndexedCache.get(kind).attributes.position.count * entry.matrices.length;
    }
    if (vertexCount === 0) { continue; }
    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    const colors = new Float32Array(vertexCount * 3);
    let offset = 0;
    for (const [kind, entry] of items) {
      const base = nonIndexedCache.get(kind);
      const basePositions = base.attributes.position.array;
      const baseNormals = base.attributes.normal.array;
      const color = kind.material.color;
      const count = base.attributes.position.count;
      for (const matrix of entry.matrices) {
        normalMatrix.getNormalMatrix(matrix);
        for (let index = 0; index < count; index += 1) {
          vector.fromArray(basePositions, index * 3).applyMatrix4(matrix).toArray(positions, offset * 3);
          vector.fromArray(baseNormals, index * 3).applyMatrix3(normalMatrix).normalize().toArray(normals, offset * 3);
          colors[offset * 3] = color.r; colors[offset * 3 + 1] = color.g; colors[offset * 3 + 2] = color.b;
          offset += 1;
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, bakedMaterials[groupName]);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    targetGroup.add(mesh);
  }
}

function buildInstancedMeshes(collector, targetGroup, castShadow) {
  const created = {};
  const bakeable = [];
  for (const kindName of Object.keys(collector)) {
    if (kindName === 'currentRoomId') { continue; }
    const entry = collector[kindName];
    const kind = furnitureKinds[kindName];
    if (!kind || entry.matrices.length === 0) { continue; }
    if (isBakeable(kind)) { bakeable.push([kindName, entry]); continue; }
    const mesh = new THREE.InstancedMesh(kind.geometry, kind.material, entry.matrices.length);
    entry.matrices.forEach((matrix, index) => {
      mesh.setMatrixAt(index, matrix);
      if (kind.colored) { mesh.setColorAt(index, entry.colors[index] || new THREE.Color('#ffffff')); }
    });
    if (mesh.instanceColor) { mesh.instanceColor.needsUpdate = true; }
    mesh.castShadow = castShadow && !kind.colored && kindName !== 'screen';
    mesh.receiveShadow = true;
    mesh.userData.sharedResources = true;
    mesh.userData.roomIds = entry.roomIds;
    mesh.userData.lightGroups = entry.lightGroups || [];
    mesh.userData.kindName = kindName;
    targetGroup.add(mesh);
    created[kindName] = mesh;
  }
  if (bakeable.length) { bakeStatic(bakeable, targetGroup, castShadow); }
  return created;
}

function gridPositions(length, pitch, padding) {
  const usable = length - padding * 2;
  const count = Math.max(Math.floor(usable / pitch) + 1, 0);
  const positions = [];
  if (usable < 0) { return positions; }
  const start = -((count - 1) * pitch) / 2;
  for (let index = 0; index < count; index += 1) { positions.push(start + index * pitch); }
  return positions;
}

export function resolveVisualStyle(room) {
  if (room.visualStyle && room.visualStyle !== 'auto') { return room.visualStyle; }
  const lowerName = (room.name || '').toLocaleLowerCase('az');
  if (lowerName.includes('çiller') || lowerName.includes('chiller') || lowerName.includes('soyutma')) { return 'chiller'; }
  if (lowerName.includes('ahu') || lowerName.includes('ventil')) { return 'ahu'; }
  if (lowerName.includes('qazan') || lowerName.includes('isitmə')) { return 'boiler'; }
  if (lowerName.includes('elektrik')) { return 'electrical'; }
  if (lowerName.includes('anbar')) { return 'storage'; }
  if (lowerName.includes('server')) { return 'server'; }
  const styleByType = { parking: 'parking', 'open-office': 'office', cabinet: 'cabinet', meeting: 'meeting', canteen: 'canteen', lobby: 'lobby', server: 'server', security: 'security', technical: 'electrical', corridor: 'none' };
  return styleByType[room.typeId] || 'none';
}

/* Otaq düzbucaqlısı "u" (uzun tərəf) və "v" (qısa tərəf) oxlarında işlənir */
function createRoomMapper(collector, rectangle, floorY, equipmentBoxes) {
  const isWide = rectangle.width >= rectangle.depth;
  const centerX = rectangle.centerX;
  const centerZ = rectangle.centerZ;
  function toWorld(u, v) { return isWide ? [centerX + u, centerZ + v] : [centerX + v, centerZ + u]; }
  return {
    lengthU: isWide ? rectangle.width : rectangle.depth,
    lengthV: isWide ? rectangle.depth : rectangle.width,
    toWorld,
    place(kindName, u, v, rotation, scaleU, scaleY, scaleV, color) {
      const [worldX, worldZ] = toWorld(u, v);
      const worldRotation = isWide ? (rotation || 0) : (rotation || 0) + Math.PI / 2;
      addInstance(collector, kindName, worldX, floorY, worldZ, worldRotation, scaleU, scaleY, scaleV, color);
    },
    /* Döşəmədən müəyyən hündürlükdə (borular, kanallar) */
    placeRaised(kindName, u, v, height, rotation, scaleU, scaleY, scaleV) {
      const [worldX, worldZ] = toWorld(u, v);
      const worldRotation = isWide ? (rotation || 0) : (rotation || 0) + Math.PI / 2;
      addInstance(collector, kindName, worldX, floorY + height, worldZ, worldRotation, scaleU, scaleY, scaleV);
    },
    /* Problemli avadanlığın konturu üçün qutu (dünya koordinatında, mərtəbə qrupuna nisbətən) */
    markEquipment(u, v, sizeU, height, sizeV, baseOffset) {
      const [worldX, worldZ] = toWorld(u, v);
      equipmentBoxes.push({ x: worldX, z: worldZ, y: floorY + (baseOffset || 0) + height / 2, width: isWide ? sizeU : sizeV, depth: isWide ? sizeV : sizeU, height });
    }
  };
}

/* ---------- Otağın doldurulması ---------- */
function furnishRoom(room, mapper, fans, floorY) {
  const style = resolveVisualStyle(room);
  const people = Math.max(Number(room.people) || 0, 0);
  const halfU = mapper.lengthU / 2;
  const halfV = mapper.lengthV / 2;
  function plants() {
    if (mapper.lengthU < 5 || mapper.lengthV < 4) { return; }
    for (const [u, v] of [[halfU - 0.7, halfV - 0.7], [-halfU + 0.7, -halfV + 0.7]]) { mapper.place('pot', u, v); mapper.place('foliage', u, v); }
  }
  if (style === 'parking') {
    /* Yeraltı parkinq: sütun toru (8,1 m), yer xətləri (2,5 × 5 m), mərkəzi keçid, park edilmiş maşınlar, jet ventilyatorlar */
    const lengthU = mapper.lengthU;
    const lengthV = mapper.lengthV;
    for (const u of gridPositions(lengthU, 8.1, 2.2)) { for (const v of gridPositions(lengthV, 8.1, 2.2)) { mapper.place('parkingColumn', u, v, 0, 1, 2.7, 1); } }
    const rowDepth = 5;
    const rows = [-lengthV / 2 + rowDepth / 2 + 0.3, lengthV / 2 - rowDepth / 2 - 0.3];
    if (lengthV >= 28) { rows.push(-rowDepth / 2, rowDepth / 2); }
    const carColors = ['#d8dde3', '#20252c', '#7b1e24', '#2c4f7c', '#9aa1a8', '#efefef', '#3d5a3a'];
    let spotIndex = 0;
    for (const v of rows) {
      for (let u = -lengthU / 2 + 1; u <= lengthU / 2 - 1 - 2.5; u += 2.5) {
        mapper.place('parkingLine', u, v, Math.PI / 2, rowDepth, 1, 1);
        spotIndex += 1;
        if ((spotIndex * 7) % 10 < 5) {
          const color = new THREE.Color(carColors[spotIndex % carColors.length]);
          mapper.place('carBody', u + 1.25, v, Math.PI / 2, 1, 1, 1, color);
          mapper.place('carWheels', u + 1.25, v, Math.PI / 2);
        }
      }
    }
    for (let u = -lengthU / 2 + 6; u <= lengthU / 2 - 6; u += 16) { mapper.placeRaised('jetFan', u, 0, 2.35, 0); }
    return;
  }
  if (style === 'office') {
    let placedDesks = 0;
    const rows = gridPositions(mapper.lengthV, 3.6, 1.6);
    const allColumns = gridPositions(mapper.lengthU, 1.6, 1.6);
    const columnsNeeded = Math.min(Math.ceil(people / Math.max(rows.length * 2, 1)), allColumns.length);
    const skip = Math.floor((allColumns.length - columnsNeeded) / 2);
    const columns = allColumns.slice(skip, skip + columnsNeeded);
    for (const rowV of rows) {
      for (const columnU of columns) {
        for (const side of [-1, 1]) {
          if (placedDesks >= people) { break; }
          const deskV = rowV + side * 0.38;
          const facing = side < 0 ? 0 : Math.PI;
          mapper.place('desk', columnU, deskV, facing);
          mapper.place('deskDivider', columnU, deskV, facing);
          mapper.place('monitor', columnU, deskV + side * 0.12, facing);
          mapper.place('screen', columnU, deskV + side * 0.12, facing);
          mapper.place('chair', columnU, deskV - side * 0.75, facing);
          placedDesks += 1;
        }
      }
    }
    if (mapper.lengthU > 10) { mapper.place('bookshelf', -halfU + 1.2, halfV - 0.4, Math.PI); mapper.place('bookshelf', halfU - 1.2, halfV - 0.4, Math.PI); }
    plants();
    return;
  }
  if (style === 'cabinet') {
    /* Kabinetlər sırası: hər kabinetdə masa, iki stul, rəf və fərdi qızdırıcı */
    const cabinetWidth = 4.2;
    const columns = gridPositions(mapper.lengthU, cabinetWidth, 1.4);
    const rows = mapper.lengthV > 9 ? [-halfV * 0.5, halfV * 0.5] : [0];
    let placed = 0;
    const cabinetCount = Math.max(people, 2);
    for (const rowV of rows) {
      for (const columnU of columns) {
        if (placed >= cabinetCount) { break; }
        mapper.place('desk', columnU, rowV, 0, 1.15, 1, 1.1);
        mapper.place('monitor', columnU, rowV - 0.1, 0);
        mapper.place('screen', columnU, rowV - 0.1, 0);
        mapper.place('chair', columnU, rowV + 0.8, 0);
        mapper.place('chair', columnU - 0.4, rowV - 1.25, Math.PI);
        mapper.place('bookshelf', columnU + 1.3, rowV - (rowV < 0 ? -1.6 : 1.6), 0, 0.6, 1, 1);
        mapper.place('electricalCabinet', columnU - 1.5, rowV + 0.9, 0, 0.6, 0.3, 0.5);
        mapper.markEquipment(columnU - 1.5, rowV + 0.9, 0.6, 0.65, 0.4);
        placed += 1;
      }
    }
    plants();
    return;
  }
  if (style === 'meeting') {
    const tableLength = Math.max(Math.min(mapper.lengthU - 3, 12), 2);
    const tableWidth = Math.max(Math.min(mapper.lengthV - 3, 2.2), 1);
    mapper.place('meetingTable', 0, 0, 0, tableLength, 1, tableWidth);
    const seatsPerSide = Math.min(Math.floor(tableLength / 0.85), Math.ceil(Math.max(people, 2) / 2));
    const seatStart = -((seatsPerSide - 1) * 0.85) / 2;
    for (let seatIndex = 0; seatIndex < seatsPerSide; seatIndex += 1) {
      mapper.place('chair', seatStart + seatIndex * 0.85, -tableWidth / 2 - 0.45, Math.PI);
      mapper.place('chair', seatStart + seatIndex * 0.85, tableWidth / 2 + 0.45, 0);
    }
    if (mapper.lengthU > 6) { mapper.place('screen', -halfU + 0.4, 0, Math.PI / 2, 4.5, 3.4, 1); }
    plants();
    return;
  }
  if (style === 'canteen') {
    const tableCount = Math.ceil(people / 4);
    let placedTables = 0;
    for (const rowV of gridPositions(mapper.lengthV - 2.5, 3.0, 1.0)) {
      for (const columnU of gridPositions(mapper.lengthU, 3.0, 1.4)) {
        if (placedTables >= tableCount) { break; }
        const v = rowV + 1.2;
        mapper.place('roundTable', columnU, v);
        mapper.place('chair', columnU, v + 0.85, 0);
        mapper.place('chair', columnU, v - 0.85, Math.PI);
        mapper.place('chair', columnU + 0.85, v, -Math.PI / 2);
        mapper.place('chair', columnU - 0.85, v, Math.PI / 2);
        placedTables += 1;
      }
    }
    const counterLength = Math.min(mapper.lengthU * 0.7, 14);
    mapper.place('counter', 0, -halfV + 1.0, 0, counterLength, 1, 0.8);
    return;
  }
  if (style === 'lobby') {
    mapper.place('reception', 0, halfV * 0.3, 0, 4.5, 1, 0.9);
    mapper.place('chair', -0.8, halfV * 0.3 + 1.0, 0);
    mapper.place('chair', 0.8, halfV * 0.3 + 1.0, 0);
    mapper.place('sofa', -halfU * 0.5, -halfV * 0.4, 0);
    mapper.place('sofa', halfU * 0.5, -halfV * 0.4, 0);
    mapper.place('roundTable', 0, -halfV * 0.4, 0, 0.8, 0.6, 0.8);
    for (const offsetU of [-halfU * 0.8, -halfU * 0.3, halfU * 0.3, halfU * 0.8]) {
      mapper.place('pot', offsetU, -halfV + 1, 0, 1.4, 1.4, 1.4);
      mapper.place('foliage', offsetU, -halfV + 1, 0, 1.4, 1.7, 1.4);
    }
    return;
  }
  if (style === 'server') {
    const rows = gridPositions(mapper.lengthV - 1.5, 2.6, 0.9);
    for (const rowV of rows) {
      const columns = gridPositions(mapper.lengthU - 3.0, 0.62, 0.8);
      for (const columnU of columns) {
        mapper.place('serverRack', columnU - 1.0, rowV, rowV < 0 ? 0 : Math.PI);
        mapper.place('rackLeds', columnU - 1.0, rowV, rowV < 0 ? 0 : Math.PI);
      }
      if (columns.length) { mapper.markEquipment(-1.0, rowV, columns.length * 0.62 + 0.2, 2.2, 1.15); }
    }
    for (const v of gridPositions(mapper.lengthV, 2.4, 1.2).slice(0, 3)) {
      mapper.place('crac', halfU - 1.1, v, Math.PI / 2);
      mapper.markEquipment(halfU - 1.1, v, 0.95, 2.05, 1.85);
    }
    return;
  }
  if (style === 'chiller') {
    let placed = 0;
    for (const rowV of gridPositions(mapper.lengthV, 4.4, 1.8)) {
      for (const columnU of gridPositions(mapper.lengthU, 6.4, 1.8)) {
        if (placed >= 6) { break; }
        mapper.place('chillerBody', columnU, rowV, 0);
        mapper.place('chillerGrille', columnU, rowV, 0);
        mapper.markEquipment(columnU, rowV, 5.2, 2.6, 2.5);
        for (const fanOffset of [-1.25, 1.25]) {
          mapper.placeRaised('fanRing', columnU + fanOffset, rowV, 2.1, 0, 1, 1, 1);
          const [worldX, worldZ] = mapper.toWorld(columnU + fanOffset, rowV);
          fans.push({ x: worldX, y: floorY + 2.12, z: worldZ, scale: 1.05, roomId: room.id });
        }
        placed += 1;
      }
    }
    return;
  }
  if (style === 'ahu') {
    let placed = 0;
    for (const rowV of gridPositions(mapper.lengthV, 5.6, 1.8)) {
      for (const columnU of gridPositions(mapper.lengthU, 9.0, 1.6)) {
        if (placed >= 4) { break; }
        mapper.place('ahuBody', columnU, rowV, 0);
        mapper.markEquipment(columnU, rowV, 7.2, 2.3, 2.4);
        /* Hava kanalları: AHU-dan binaya enən düzbucaqlı kanal və dairəvi kanal */
        mapper.placeRaised('ductRun', columnU + 4.0, rowV, 1.6, 0, 1.2, 1, 1.1);
        mapper.placeRaised('ductRun', columnU + 4.6, rowV, 0.4, 0, 1.0, 1.0, 1.0);
        mapper.placeRaised('ductRound', columnU - 0.5, rowV + 1.6, 1.6, 0, 6.0, 1, 1);
        const [worldX, worldZ] = mapper.toWorld(columnU - 2.6, rowV);
        fans.push({ x: worldX, y: floorY + 2.2, z: worldZ, scale: 0.8, roomId: room.id });
        placed += 1;
      }
    }
    return;
  }
  if (style === 'boiler') {
    const boilerPositions = gridPositions(mapper.lengthU - 2, 3.0, 1.2).slice(0, 5);
    for (const columnU of boilerPositions) {
      mapper.place('boiler', columnU, -halfV * 0.3, 0);
      mapper.place('burner', columnU, -halfV * 0.3, 0);
      mapper.place('flame', columnU, -halfV * 0.3, 0);
      mapper.place('pump', columnU, halfV * 0.4, 0);
      mapper.markEquipment(columnU, -halfV * 0.3, 1.9, 3.0, 2.2);
    }
    if (boilerPositions.length > 1) {
      const pipeLength = boilerPositions[boilerPositions.length - 1] - boilerPositions[0] + 2.5;
      for (const [kind, v, height] of [['pipe', -halfV * 0.3 + 1.1, 2.6], ['pipeBlue', -halfV * 0.3 + 1.35, 2.3], ['pipe', halfV * 0.4, 0.35], ['pipeBlue', halfV * 0.4 + 0.35, 0.35]]) {
        mapper.placeRaised(kind, 0, v, height, 0, pipeLength, 1, 1);
      }
    }
    return;
  }
  if (style === 'electrical') {
    for (const columnU of gridPositions(mapper.lengthU, 0.85, 1.0)) {
      mapper.place('electricalCabinet', columnU, -halfV + 0.8, 0);
      mapper.place('cabinetLed', columnU, -halfV + 0.8, 0);
      if (mapper.lengthV > 6) { mapper.place('electricalCabinet', columnU, halfV - 0.8, Math.PI); mapper.place('cabinetLed', columnU, halfV - 0.8, Math.PI); }
    }
    mapper.markEquipment(0, -halfV + 0.8, mapper.lengthU - 1.6, 2.1, 0.7);
    return;
  }
  if (style === 'storage') {
    for (const rowV of gridPositions(mapper.lengthV, 2.6, 1.2)) {
      for (const columnU of gridPositions(mapper.lengthU, 2.7, 1.6)) { mapper.place('shelf', columnU, rowV); }
    }
    return;
  }
  if (style === 'security') {
    mapper.place('desk', 0, 0, 0, 2.2, 1, 1);
    for (const offsetU of [-0.7, 0, 0.7]) { mapper.place('monitor', offsetU, -0.15, 0); mapper.place('screen', offsetU, -0.15, 0); }
    mapper.place('chair', -0.5, 0.8, 0);
    mapper.place('chair', 0.5, 0.8, 0);
    mapper.place('electricalCabinet', halfU - 0.8, -halfV + 0.7, 0);
  }
}

/* Divar + ortada qapı boşluğu + qapı tayı */
function addWallWithDoor(wallParts, collector, centerX, centerZ, length, axis, floorY, wallHeight) {
  const doorWidth = 1.1;
  const doorHeight = 2.2;
  if (length < 2.8) {
    wallParts.push(axis === 'x' ? boxPart(length, wallHeight, WALL_THICKNESS, centerX, floorY + wallHeight / 2, centerZ)
      : boxPart(WALL_THICKNESS, wallHeight, length, centerX, floorY + wallHeight / 2, centerZ));
    return;
  }
  const segmentLength = (length - doorWidth) / 2;
  const offset = doorWidth / 2 + segmentLength / 2;
  for (const direction of [-1, 1]) {
    if (axis === 'x') { wallParts.push(boxPart(segmentLength, wallHeight, WALL_THICKNESS, centerX + direction * offset, floorY + wallHeight / 2, centerZ)); }
    else { wallParts.push(boxPart(WALL_THICKNESS, wallHeight, segmentLength, centerX, floorY + wallHeight / 2, centerZ + direction * offset)); }
  }
  const lintelHeight = wallHeight - doorHeight;
  if (axis === 'x') { wallParts.push(boxPart(doorWidth, lintelHeight, WALL_THICKNESS, centerX, floorY + doorHeight + lintelHeight / 2, centerZ)); }
  else { wallParts.push(boxPart(WALL_THICKNESS, lintelHeight, doorWidth, centerX, floorY + doorHeight + lintelHeight / 2, centerZ)); }
  /* Yarıaçıq qapı tayı */
  if (axis === 'x') { addInstance(collector, 'doorLeaf', centerX - doorWidth / 2 + 0.05, floorY, centerZ + 0.35, -Math.PI / 2 + 0.6, 1, 1, 1); }
  else { addInstance(collector, 'doorLeaf', centerX + 0.35, floorY, centerZ - doorWidth / 2 + 0.05, 0.6, 1, 1, 1); }
}

function disposeObject(root) {
  root.traverse((object) => {
    if (object.userData && object.userData.sharedResources) { return; }
    if (object.geometry && !object.userData.sharedGeometry && object.geometry !== PICK_GEOMETRY) { object.geometry.dispose(); }
    if (object.material && object.userData.ownMaterial) { object.material.dispose(); }
    if (object.isCSS2DObject && object.element && object.element.parentNode) { object.element.parentNode.removeChild(object.element); }
  });
  while (root.children.length > 0) { root.remove(root.children[0]); }
}

/* =========================================================
   BİNA GÖRÜNÜŞÜ
   ========================================================= */
export class BuildingView {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.options = options;
    this.group = new THREE.Group();
    this.siteGroup = new THREE.Group();
    this.annexGroup = new THREE.Group();
    scene.add(this.group);
    scene.add(this.siteGroup);
    scene.add(this.annexGroup);
    this.entityPickMeshes = [];
    this.annexViews = [];
    this.groundMode = 'solid';
    this.floors = [];
    this.roomEntries = new Map();
    this.pickMeshes = [];
    this.fanObjects = [];
    this.liftCabins = [];
    this.particleMaterials = { heating: createParticleMaterial(EFFECT_COLORS.heating), cooling: createParticleMaterial(EFFECT_COLORS.cooling), air: createParticleMaterial(EFFECT_COLORS.air) };
    this.layout = { viewMode: 'cutaway', explode: 0, selectedFloorIndex: -1 };
    this.isNight = false;
    this.roomStates = {};
    this.hoverOutline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: '#8fd0ff', transparent: true, opacity: 0.9 }));
    this.hoverOutline.visible = false;
    this.selectOutline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: '#ffffff' }));
    this.selectOutline.visible = false;
    this.selectFill = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#7cc4ff', transparent: true, opacity: 0.1, depthWrite: false }));
    this.selectFill.visible = false;
    this.cameraDirection = new THREE.Vector3();
  }

  dimensions() {
    const building = this.model.building;
    return {
      width: Math.max(Number(building.footprintWidth) || 60, 16),
      depth: Math.max(Number(building.footprintDepth) || 36, 12),
      floorHeight: Math.max(Number(building.floorHeight) || 4, 3)
    };
  }

  build(model) {
    this.model = model;
    disposeObject(this.group);
    this.floors = [];
    this.roomEntries = new Map();
    this.pickMeshes = [];
    this.fanObjects = [];
    this.liftCabins = [];
    this.entityPickMeshes = [];
    this.deviceEntries = new Map();
    this.electricEntries = new Map();
    this.manualRoomGlow = null;
    this.undergroundCount = model.floors.filter((floor) => floor.underground).length;
    const dimensions = this.dimensions();
    model.floors.forEach((floor, floorIndex) => this.buildFloor(floor, floorIndex, dimensions));
    this.buildLiftCabins(dimensions);
    this.group.add(this.hoverOutline, this.selectOutline, this.selectFill);
    this.buildConnections();
    if (!this.options.isAnnex) {
      this.buildSite(dimensions);
      this.buildAnnexes(dimensions);
      this.buildUndergroundSection(dimensions);
      this.applyGroundMode();
    }
    this.applyLayout(true);
    for (const floorEntry of this.floors) { floorEntry.group.position.y = floorEntry.currentY; }
    this.applyRoomStates(this.roomStates);
  }

  /* ---------- Mərtəbə ---------- */
  buildFloor(floor, floorIndex, dimensions) {
    const { width, depth, floorHeight } = dimensions;
    const kind = floor.kind || 'office';
    const floorGroup = new THREE.Group();
    floorGroup.userData.floorIndex = floorIndex;
    const isRoof = kind === 'roof';
    const wallHeight = Math.min(floorHeight - SLAB_THICKNESS - 0.45, 3.1);
    const floorY = SLAB_THICKNESS;
    const collector = createCollector();
    const fans = [];
    const equipmentBoxesByRoom = {};

    /* Döşəmə plitəsi */
    const slab = new THREE.Mesh(new THREE.BoxGeometry(width, SLAB_THICKNESS, depth), materials.concrete);
    slab.position.y = SLAB_THICKNESS / 2;
    slab.castShadow = true;
    slab.receiveShadow = true;
    floorGroup.add(slab);

    /* Nüvə (lift + pilləkən) qərb tərəfdə */
    const coreWidth = Math.min(9, width * 0.16);
    const innerLeft = -width / 2 + INTERIOR_MARGIN + coreWidth;
    const innerWidth = width / 2 - INTERIOR_MARGIN - innerLeft;
    const innerDepth = depth - INTERIOR_MARGIN * 2;
    const innerFront = -depth / 2 + INTERIOR_MARGIN;
    /* Plan rejimi (floor.plan): otaqların öz düzbucaqlısı və divarları var; əks halda avtomatik treemap düzülüşü */
    const hasPlan = Boolean(floor.plan && Array.isArray(floor.plan.walls));
    const rectangles = hasPlan
      ? floor.rooms.map((room) => {
        const rect = room.rect || { x: innerLeft + innerWidth / 2, z: 0, width: 6, depth: 5 };
        return { room, x: rect.x - rect.width / 2 - innerLeft, z: rect.z - rect.depth / 2 - innerFront, width: Math.max(rect.width, 0.5), depth: Math.max(rect.depth, 0.5) };
      })
      : layoutRoomsSquarified(floor.rooms, innerWidth, innerDepth);
    const wallParts = [];
    const tileParts = [];
    const roomsOfFloor = [];

    for (const rectangle of rectangles) {
      const room = rectangle.room;
      rectangle.centerX = innerLeft + rectangle.x + rectangle.width / 2;
      rectangle.centerZ = innerFront + rectangle.z + rectangle.depth / 2;
      const roomType = this.model.roomTypes.find((type) => type.id === room.typeId) || { color: '#888888' };

      /* Döşəmə örtüyü — otaq tipinin rəngi ilə yüngül tonlanmış (bütün mərtəbə bir həndəsədə) */
      const tileGeometry = new THREE.BoxGeometry(Math.max(rectangle.width - 0.06, 0.2), 0.04, Math.max(rectangle.depth - 0.06, 0.2));
      tileGeometry.translate(rectangle.centerX, floorY + 0.02, rectangle.centerZ);
      const baseColor = new THREE.Color(isRoof ? '#5b626b' : '#d6d3cd');
      const tint = new THREE.Color(roomType.color);
      const tileColor = baseColor.lerp(tint, isRoof ? 0.25 : room.typeId === 'corridor' ? 0.12 : 0.32);
      const colorArray = new Float32Array(tileGeometry.attributes.position.count * 3);
      for (let index = 0; index < tileGeometry.attributes.position.count; index += 1) { tileColor.toArray(colorArray, index * 3); }
      tileGeometry.setAttribute('color', new THREE.BufferAttribute(colorArray, 3));
      tileParts.push(tileGeometry.toNonIndexed());

      /* Divarlar: hər otağın yalnız "sağ" və "arxa" kənarı (qonşularla təkrar olmasın) */
      collector.currentRoomId = room.id;
      if (!isRoof && !hasPlan) {
        const rightEdge = rectangle.x + rectangle.width;
        const backEdge = rectangle.z + rectangle.depth;
        if (rightEdge < innerWidth - 0.05) { addWallWithDoor(wallParts, collector, innerLeft + rightEdge, rectangle.centerZ, rectangle.depth, 'z', floorY, wallHeight); }
        if (backEdge < innerDepth - 0.05) { addWallWithDoor(wallParts, collector, rectangle.centerX, innerFront + backEdge, rectangle.width, 'x', floorY, wallHeight); }
        if (rectangle.x < 0.05) { addWallWithDoor(wallParts, collector, innerLeft, rectangle.centerZ, rectangle.depth, 'z', floorY, wallHeight); }
      }

      /* Mebel və avadanlıq */
      const equipmentBoxes = [];
      const mapper = createRoomMapper(collector, rectangle, floorY + 0.04, equipmentBoxes);
      furnishRoom(room, mapper, fans, floorY + 0.04);
      equipmentBoxesByRoom[room.id] = equipmentBoxes;
      this.placeRoomDevices(room, rectangle, floor, floorIndex, floorGroup, collector, floorY + 0.04, wallHeight);

      /* Tavan işıq panelləri (rəngi otağın vəziyyətinə görə dəyişir) */
      const ceilingLightPoints = [];
      if (!isRoof && room.typeId !== 'corridor' || resolveVisualStyle(room) === 'storage') {
        for (const u of gridPositions(rectangle.width, 2.6, 1.0)) {
          for (const v of gridPositions(rectangle.depth, 2.6, 1.0)) {
            const lightPoint = { x: rectangle.centerX + u, y: floorY + wallHeight - 0.12, z: rectangle.centerZ + v };
            ceilingLightPoints.push(lightPoint);
            addInstance(collector, 'ceilingLight', lightPoint.x, floorY + wallHeight - 0.05, lightPoint.z, 0, 1, 1, 1, new THREE.Color('#222'));
          }
        }
      }

      /* Klik üçün görünməz həcm */
      const pickMesh = makePickMesh(Math.max(rectangle.width - 0.2, 0.3), wallHeight, Math.max(rectangle.depth - 0.2, 0.3));
      pickMesh.position.set(rectangle.centerX, floorY + wallHeight / 2, rectangle.centerZ);
      pickMesh.userData = { floorId: floor.id, roomId: room.id, floorIndex };
      floorGroup.add(pickMesh);

      const entry = {
        room, floor, floorIndex, rectangle, pickMesh, wallHeight, floorY, floorGroup,
        center: new THREE.Vector3(rectangle.centerX, floorY + wallHeight / 2, rectangle.centerZ),
        effects: null, equipmentBoxes, ceilingLightPoints
      };
      this.roomEntries.set(room.id, entry);
      roomsOfFloor.push(entry);
      if ((room.findingIds || []).length > 0) { this.createAnomalyEffects(entry); }
    }
    collector.currentRoomId = null;
    if (hasPlan) { this.buildPlanWalls(floor, floorIndex, floorGroup, collector, wallParts, floorY, wallHeight); }
    this.placeElectrical(floor, floorIndex, floorGroup, collector, floorY + 0.04, wallHeight);

    if (tileParts.length) {
      const tiles = new THREE.Mesh(merge(tileParts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, envMapIntensity: 0.4 }));
      tiles.userData.ownMaterial = true;
      tiles.receiveShadow = true;
      floorGroup.add(tiles);
    }
    if (!isRoof) { this.buildCore(floorGroup, collector, wallParts, dimensions, coreWidth, kind, wallHeight); }
    else { this.buildRoofCore(floorGroup, dimensions, coreWidth); }
    if (wallParts.length > 0) {
      const walls = new THREE.Mesh(merge(wallParts), materials.wall);
      walls.castShadow = true;
      walls.receiveShadow = true;
      floorGroup.add(walls);
    }

    const furniture = buildInstancedMeshes(collector, floorGroup, isRoof);
    const ceilingLights = furniture.ceilingLight || null;
    const deviceLights = ['ledPanel', 'downlight', 'batten', 'floodLight'].map((kindName) => furniture[kindName]).filter(Boolean);

    for (const fan of fans) {
      const blades = new THREE.Mesh(fanBladeGeometry, fanBladeMaterial);
      blades.userData.sharedResources = true;
      blades.position.set(fan.x, fan.y, fan.z);
      blades.scale.setScalar(fan.scale);
      floorGroup.add(blades);
      this.fanObjects.push({ mesh: blades, roomId: fan.roomId, speed: 2 });
    }

    const facade = this.buildFacade(floorGroup, floor.underground ? 'underground' : kind, floorIndex, dimensions, roomsOfFloor, innerLeft, innerFront);
    if (kind === 'ground' && !this.options.isAnnex) { this.buildEntrance(floorGroup, dimensions); }
    if (isRoof) { this.buildRoofExtras(floorGroup, roomsOfFloor, dimensions); }

    /* Mərtəbə etiketi (partlamış görünüşdə) */
    const labelElement = document.createElement('div');
    labelElement.className = 'floor-tag';
    labelElement.textContent = floor.name;
    const floorLabel = new CSS2DObject(labelElement);
    floorLabel.position.set(width / 2 + 3, floorHeight * 0.45, depth / 2);
    floorLabel.center.set(0, 0.5);
    floorLabel.visible = false;
    floorGroup.add(floorLabel);

    this.group.add(floorGroup);
    this.floors.push({ floor, index: floorIndex, group: floorGroup, kind, facade, ceilingLights, deviceLights, rooms: roomsOfFloor, label: floorLabel, currentY: null, targetY: 0, hidden: false, wallHeight });
    this.pickMeshes.push(...roomsOfFloor.map((entry) => entry.pickMesh));
  }

  /* ---------- Nüvə: 2 lift şaxtası + pilləkən qəfəsi ---------- */
  buildCore(floorGroup, collector, wallParts, dimensions, coreWidth, kind, wallHeight) {
    const { width, depth, floorHeight } = dimensions;
    const elevatorSettings = this.model.building.elevators || {};
    const centerX = Math.max(-width / 2 + coreWidth / 2 + 1, Math.min(width / 2 - coreWidth / 2 - 1, Number(elevatorSettings.x) || 0));
    const centerZ = Math.max(-depth / 2 + 6, Math.min(depth / 2 - 6, Number(elevatorSettings.z) || 0));
    const left = centerX - coreWidth / 2;
    const coreDepth = Math.min(depth * 0.55, 18);
    const frontZ = centerZ - coreDepth / 2;
    const backZ = centerZ + coreDepth / 2;
    const floorY = SLAB_THICKNESS;
    const shaftDepth = 2.6;
    const coreParts = [];
    /* Nüvənin xarici divarları (lift qapıları şərqə baxır) */
    coreParts.push(boxPart(WALL_THICKNESS * 1.6, wallHeight, coreDepth, left + coreWidth, floorY + wallHeight / 2, 0));
    coreParts.push(boxPart(coreWidth, wallHeight, WALL_THICKNESS * 1.6, left + coreWidth / 2, floorY + wallHeight / 2, frontZ));
    coreParts.push(boxPart(coreWidth, wallHeight, WALL_THICKNESS * 1.6, left + coreWidth / 2, floorY + wallHeight / 2, backZ));
    /* Lift şaxtaları arasında arakəsmə */
    for (let shaftIndex = 0; shaftIndex <= 2; shaftIndex += 1) {
      const z = frontZ + 0.4 + shaftIndex * shaftDepth;
      coreParts.push(boxPart(coreWidth * 0.45, wallHeight, WALL_THICKNESS, left + coreWidth * 0.775, floorY + wallHeight / 2, z));
    }
    /* Nüvə: divarlar, lift qapıları, pilləkən meydançası və döşəmə bir meshdə (rənglər təpədə) */
    const structureParts = coreParts.map((geometry) => ({ geometry, color: '#b9bcc2' }));
    for (let shaftIndex = 0; shaftIndex < 2; shaftIndex += 1) {
      const z = frontZ + 0.4 + shaftDepth * (shaftIndex + 0.5);
      structureParts.push({ geometry: boxPart(0.06, 2.2, 1.3, left + coreWidth + 0.1, floorY + 1.1, z), color: '#aab3bd' });
    }
    const stairStartZ = frontZ + 0.4 + shaftDepth * 2 + 0.6;
    const stairAvailable = backZ - stairStartZ - 0.4;
    const stepCount = Math.max(4, Math.min(12, Math.floor(stairAvailable / 0.3)));
    const flightWidth = coreWidth * 0.4;
    for (let stepIndex = 0; stepIndex < stepCount; stepIndex += 1) {
      const stepHeight = (floorHeight / 2) / stepCount;
      addInstance(collector, 'stairStep', left + coreWidth * 0.28, floorY + stepHeight * (stepIndex + 0.5), stairStartZ + stepIndex * 0.3, 0, flightWidth, stepHeight / 0.17, 1);
      addInstance(collector, 'stairStep', left + coreWidth * 0.72, floorY + floorHeight / 2 + stepHeight * (stepIndex + 0.5), stairStartZ + (stepCount - 1 - stepIndex) * 0.3, 0, flightWidth, stepHeight / 0.17, 1);
    }
    structureParts.push({ geometry: boxPart(coreWidth * 0.9, 0.18, 1.4, left + coreWidth / 2, floorY + floorHeight / 2, stairStartZ + stepCount * 0.3 + 0.6), color: '#bfc3c8' });
    structureParts.push({ geometry: boxPart(coreWidth, 0.03, coreDepth, left + coreWidth / 2, floorY + 0.015, centerZ), color: '#9da1a7' });
    const structure = new THREE.Mesh(mergeColored(structureParts), structureMaterial);
    structure.castShadow = true;
    structure.receiveShadow = true;
    floorGroup.add(structure);
    const exitMaterial = new THREE.MeshBasicMaterial({ color: '#42ff88', transparent: true, opacity: 0.95, toneMapped: false });
    const exitSign = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42, 1.5), exitMaterial);
    exitSign.userData.ownMaterial = true;
    exitSign.position.set(left + coreWidth + 0.12, floorY + 2.35, Math.min(stairStartZ + 0.8, backZ - 1));
    floorGroup.add(exitSign);
    const exitPath = new THREE.Mesh(new THREE.BoxGeometry(Math.max(2, coreWidth * 0.8), 0.025, 0.42), new THREE.MeshBasicMaterial({ color: '#38e879', transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }));
    exitPath.userData.ownMaterial = true;
    exitPath.position.set(left + coreWidth * 1.35, floorY + 0.04, exitSign.position.z);
    exitPath.renderOrder = 4;
    floorGroup.add(exitPath);
    const lobbyDepth = Math.max(3, Math.min(10, Number(elevatorSettings.lobbyDepth) || 5));
    const lobby = new THREE.Mesh(new THREE.BoxGeometry(lobbyDepth, 0.035, shaftDepth * 2 + 0.8), new THREE.MeshBasicMaterial({ color: kind === 'ground' ? '#d8e7df' : '#d9dde2' }));
    lobby.position.set(left + coreWidth + lobbyDepth / 2, floorY + 0.03, frontZ + 0.4 + shaftDepth);
    floorGroup.add(lobby);
    if (kind === 'ground') {
      addInstance(collector, 'reception', lobby.position.x + lobbyDepth * 0.28, floorY, lobby.position.z, -Math.PI / 2, 0.9, 0.9, 0.9);
      const labelElement = document.createElement('div'); labelElement.className = 'room-label'; labelElement.textContent = 'LİFT LOBBİ / RESEPSİON';
      const lobbyLabel = new CSS2DObject(labelElement);
      lobbyLabel.position.set(lobby.position.x, floorY + 2.5, lobby.position.z); floorGroup.add(lobbyLabel);
    }
    this.coreGeometry = { left, coreWidth, frontZ, shaftDepth, centerX, centerZ };
  }

  buildRoofCore(floorGroup, dimensions, coreWidth) {
    const { width, depth, floorHeight } = dimensions;
    const elevators = this.model.building.elevators || {};
    const centerX = Math.max(-width / 2 + coreWidth / 2 + 1, Math.min(width / 2 - coreWidth / 2 - 1, Number(elevators.x) || 0));
    const centerZ = Math.max(-depth / 2 + 6, Math.min(depth / 2 - 6, Number(elevators.z) || 0));
    const left = centerX - coreWidth / 2;
    const penthouse = new THREE.Mesh(new THREE.BoxGeometry(coreWidth, floorHeight * 0.85, 9), materials.parapet);
    penthouse.position.set(left + coreWidth / 2, SLAB_THICKNESS + floorHeight * 0.425, centerZ);
    penthouse.castShadow = true;
    penthouse.receiveShadow = true;
    floorGroup.add(penthouse);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(coreWidth + 0.4, 0.2, 9.4), materials.slabEdge);
    cap.position.set(penthouse.position.x, SLAB_THICKNESS + floorHeight * 0.85 + 0.1, -1);
    floorGroup.add(cap);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.1, 1.0), materials.metalDoor);
    door.position.set(left + coreWidth + 0.03, SLAB_THICKNESS + 1.05, 1.5);
    floorGroup.add(door);
  }

  buildLiftCabins(dimensions) {
    if (!this.coreGeometry) { return; }
    const { left, coreWidth, frontZ, shaftDepth } = this.coreGeometry;
    const elevatorCount = Math.max(0, Math.min(2, Math.round(Number(this.model.building.elevators && this.model.building.elevators.count) || 0)));
    for (let shaftIndex = 0; shaftIndex < elevatorCount; shaftIndex += 1) {
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(coreWidth * 0.38, 2.4, shaftDepth - 0.4), materials.liftCabin);
      cabin.position.set(left + coreWidth * 0.775, 0, frontZ + 0.4 + shaftDepth * (shaftIndex + 0.5));
      cabin.castShadow = false;
      this.group.add(cabin);
      this.liftCabins.push({ mesh: cabin, phase: shaftIndex * 2.7, speed: 0.11 + shaftIndex * 0.03 });
    }
  }

  /* ---------- Kataloq cihazları: otaqda yerləşmə (açıq mövqe və ya bağlama nöqtəsinə görə avtomatik düzülüş) ---------- */
  setCatalog(index) { this.catalogIndex = index; }
  devicePositions(device, item, rectangle, floorY, wallHeight) {
    const quantity = Math.max(1, Math.min(400, Math.round(Number(device.quantity) || 1)));
    const mounting = item.mounting || 'floor';
    const ceilingY = floorY + wallHeight - 0.04;
    const wallHeights = { splitIndoor: 2.45, floodLight: 2.9, airCurtain: 2.6 };
    if (device.position) {
      const base = { x: Number(device.position.x) || 0, z: Number(device.position.z) || 0, rotation: Number(device.rotation) || 0 };
      const y = mounting === 'ceiling' ? ceilingY : mounting === 'wall' ? floorY + (wallHeights[item.mesh] || 0) : floorY;
      return Array.from({ length: quantity }, (_, index) => ({ x: base.x + (index % 4) * 0.9, y, z: base.z + Math.floor(index / 4) * 0.9, rotation: base.rotation }));
    }
    const margin = 0.7;
    const width = Math.max(rectangle.width - margin * 2, 0.5);
    const depth = Math.max(rectangle.depth - margin * 2, 0.5);
    if (mounting === 'wall') {
      /* Divarlar boyu: perimetri bərabər bölürük, hər cihaz divara söykənir və otağa baxır */
      const perimeter = 2 * (width + depth);
      const positions = [];
      for (let index = 0; index < quantity; index += 1) {
        let along = (index + 0.5) * perimeter / quantity;
        const inset = 0.08;
        let x; let z; let rotation;
        if (along < width) { x = rectangle.centerX - width / 2 + along; z = rectangle.centerZ - rectangle.depth / 2 + inset; rotation = 0; }
        else if ((along -= width) < depth) { x = rectangle.centerX + rectangle.width / 2 - inset; z = rectangle.centerZ - depth / 2 + along; rotation = -Math.PI / 2; }
        else if ((along -= depth) < width) { x = rectangle.centerX + width / 2 - along; z = rectangle.centerZ + rectangle.depth / 2 - inset; rotation = Math.PI; }
        else { along -= width; x = rectangle.centerX - rectangle.width / 2 + inset; z = rectangle.centerZ + depth / 2 - along; rotation = Math.PI / 2; }
        positions.push({ x, y: floorY + (wallHeights[item.mesh] || 0), z, rotation });
      }
      return positions;
    }
    const columns = Math.max(1, Math.round(Math.sqrt(quantity * width / depth)));
    const rows = Math.ceil(quantity / columns);
    const positions = [];
    for (let index = 0; index < quantity; index += 1) {
      const column = index % columns; const row = Math.floor(index / columns);
      positions.push({ x: rectangle.centerX - width / 2 + (column + 0.5) * width / columns, y: mounting === 'ceiling' ? ceilingY : floorY, z: rectangle.centerZ - depth / 2 + (row + 0.5) * depth / rows, rotation: 0 });
    }
    return positions;
  }
  placeRoomDevices(room, rectangle, floor, floorIndex, floorGroup, collector, floorY, wallHeight) {
    if (!this.catalogIndex) { return; }
    for (const device of room.devices || []) {
      const item = device.catalogId ? this.catalogIndex.get(device.catalogId) : null;
      if (!item || item.entity) { continue; }
      const kindName = furnitureKinds[item.mesh] ? item.mesh : 'genericDevice';
      const positions = this.devicePositions(device, item, rectangle, floorY, wallHeight);
      collector.currentLightGroup = item.lightGroup || null;
      /* Otağın vizual üslubu (çiller, AHU, qazanxana, server) bu avadanlığı artıq göstərirsə, təkrar çəkmirik — seçim qutusu qalır */
      const depictedByStyle = !device.position && ['chiller', 'ahu', 'boiler', 'server'].includes(resolveVisualStyle(room)) && ['chillerBody', 'ahuBody', 'boiler', 'crac', 'serverRack', 'pump'].includes(kindName);
      for (const position of depictedByStyle ? [] : positions) {
        addInstance(collector, kindName, position.x, position.y, position.z, position.rotation, 1, 1, 1, furnitureKinds[kindName].colored ? new THREE.Color('#222222') : null);
      }
      collector.currentLightGroup = null;
      const size = MOUNT_SIZES[item.mounting] || MOUNT_SIZES.floor;
      this.deviceEntries.set(device.id, { device, item, room, floor, floorIndex, floorGroup, positions, size });
      positions.slice(0, 40).forEach((position) => {
        const pick = makePickMesh(size[0], size[1], size[2]);
        const centerY = item.mounting === 'ceiling' ? position.y - size[1] / 2 : item.mounting === 'wall' ? position.y + size[1] / 2 : position.y + size[1] / 2;
        pick.position.set(position.x, centerY, position.z);
        pick.rotation.y = position.rotation;
        pick.userData = { entityKind: 'device', entityId: device.id, floorIndex, priority: 3 };
        floorGroup.add(pick);
        this.entityPickMeshes.push(pick);
      });
    }
  }
  /* Rozetka, uzatma və panellər (mərtəbəyə bağlı, açıq mövqe ilə) */
  placeElectrical(floor, floorIndex, floorGroup, collector, floorY, wallHeight) {
    const electrical = this.model.electrical;
    if (!electrical) { return; }
    const entries = [
      ...(electrical.outlets || []).filter((outlet) => outlet.floorId === floor.id).map((outlet) => ({ entity: outlet, kind: 'outlet', mesh: outlet.kind === 'extension' ? 'extensionStrip' : 'socketPlate', size: outlet.kind === 'extension' ? [0.5, 0.2, 0.3] : [0.3, 0.4, 0.25] })),
      ...(electrical.switches || []).filter((item) => item.floorId === floor.id).map((item) => ({ entity: item, kind: 'switch', mesh: 'socketPlate', size: [0.28, 0.42, 0.2] })),
      ...(electrical.panels || []).filter((panel) => panel.floorId === floor.id).map((panel) => ({ entity: panel, kind: 'panel', mesh: 'electricalCabinet', size: [0.9, 2.1, 0.7] }))
    ];
    void wallHeight;
    for (const entry of entries) {
      const position = entry.entity.position || { x: 0, z: 0 };
      const rotation = Number(entry.entity.rotation) || 0;
      addInstance(collector, entry.mesh, position.x, floorY, position.z, rotation);
      const pick = makePickMesh(entry.size[0], entry.size[1], entry.size[2]);
      pick.position.set(position.x, floorY + entry.size[1] / 2, position.z);
      pick.rotation.y = rotation;
      pick.userData = { entityKind: entry.kind, entityId: entry.entity.id, floorIndex, priority: 4 };
      floorGroup.add(pick);
      this.entityPickMeshes.push(pick);
      const anchorY = entry.kind === 'panel' ? floorY + 1.6 : entry.kind === 'switch' ? floorY + 1.1 : entry.mesh === 'socketPlate' ? floorY + 0.3 : floorY + 0.05;
      this.electricEntries.set(entry.entity.id, { entity: entry.entity, kind: entry.kind, floorIndex, floorGroup, anchor: new THREE.Vector3(position.x, anchorY, position.z), size: entry.size, floorY });
    }
  }
  /* Qoşulma xətləri: cihaz → rozetka/uzatma → panel; rəngi yükə görə (yaşıl / sarı / qırmızı) */
  buildConnections() {
    this.connectionLines = [];
    this.connectionSegmentCount = 0;
    const byFloor = new Map();
    const pushSegment = (floorIndex, from, to, targetId) => {
      if (!byFloor.has(floorIndex)) { byFloor.set(floorIndex, []); }
      byFloor.get(floorIndex).push({ from, to, targetId });
    };
    const pushOrthogonal = (floorIndex, from, to, targetId, trayY) => {
      const height = Math.max(from.y, to.y, trayY || 0);
      const points = [from.clone()];
      if (Math.abs(from.y - height) > 0.03) { points.push(new THREE.Vector3(from.x, height, from.z)); }
      if (Math.abs(from.x - to.x) > 0.03) { points.push(new THREE.Vector3(to.x, height, from.z)); }
      if (Math.abs(from.z - to.z) > 0.03) { points.push(new THREE.Vector3(to.x, height, to.z)); }
      if (Math.abs(to.y - height) > 0.03) { points.push(to.clone()); }
      for (let index = 1; index < points.length; index += 1) { pushSegment(floorIndex, points[index - 1], points[index], targetId); }
    };
    for (const entry of this.deviceEntries.values()) {
      const outletId = entry.device.outletId;
      const outlet = outletId && this.electricEntries.get(outletId);
      if (!outlet || outlet.floorIndex !== entry.floorIndex) { continue; }
      const wallSwitch = entry.device.switchId && this.electricEntries.get(entry.device.switchId);
      /* Layout modelində (W1-5) cihaz sayı çoxdur: hər cihaz qeydindən ən çox 4 xətt çəkilir ki, sxem oxunaqlı qalsın */
      const drawnPositions = this.model.layoutId ? entry.positions.slice(0, 4) : entry.positions;
      for (const position of drawnPositions) {
        const deviceAnchor = new THREE.Vector3(position.x, position.y + 0.25, position.z);
        const floorData = this.floors[entry.floorIndex];
        const trayY = floorData ? outlet.floorY + floorData.wallHeight - 0.22 : Math.max(deviceAnchor.y, outlet.anchor.y);
        pushOrthogonal(entry.floorIndex, outlet.anchor.clone(), deviceAnchor, outletId, trayY);
        if (wallSwitch && wallSwitch.floorIndex === entry.floorIndex) { pushOrthogonal(entry.floorIndex, wallSwitch.anchor.clone(), deviceAnchor.clone(), wallSwitch.entity.id, trayY); }
      }
    }
    /* Tam otaq sxemi: daxili tavan lampaları və kataloq modeli olmayan köhnə cihazlar da şəbəkəyə daxil edilir. */
    for (const roomEntry of this.roomEntries.values()) {
      const room = roomEntry.room;
      const devices = room.devices || [];
      const roomCenter = { x: roomEntry.rectangle.centerX, z: roomEntry.rectangle.centerZ };
      const outletId = devices.map((device) => device.outletId).find(Boolean);
      const linkedOutlet = outletId && (this.model.electrical.outlets || []).find((item) => item.id === outletId);
      const roomSwitch = (this.model.electrical.switches || [])
        .filter((item) => item.floorId === roomEntry.floor.id && (!linkedOutlet || item.circuitId === linkedOutlet.circuitId))
        .sort((first, second) => Math.hypot(first.position.x - roomCenter.x, first.position.z - roomCenter.z) - Math.hypot(second.position.x - roomCenter.x, second.position.z - roomCenter.z))[0];
      const roomOutlet = outletId ? this.electricEntries.get(outletId) : [...this.electricEntries.values()]
        .filter((entry) => entry.kind === 'outlet' && entry.floorIndex === roomEntry.floorIndex)
        .sort((first, second) => first.anchor.distanceTo(roomEntry.center) - second.anchor.distanceTo(roomEntry.center))[0];
      const switchEntry = roomSwitch && this.electricEntries.get(roomSwitch.id);
      const lightingSource = switchEntry || roomOutlet;
      if (lightingSource) {
        for (const point of roomEntry.ceilingLightPoints || []) {
          pushOrthogonal(roomEntry.floorIndex, lightingSource.anchor.clone(), new THREE.Vector3(point.x, point.y, point.z), lightingSource.entity.id, roomEntry.floorY + roomEntry.wallHeight - 0.18);
        }
      }
      devices.forEach((device, deviceIndex) => {
        if (this.deviceEntries.has(device.id) || !roomOutlet) { return; }
        const columns = Math.max(1, Math.ceil(Math.sqrt(devices.length)));
        const x = roomCenter.x + ((deviceIndex % columns) - (columns - 1) / 2) * 0.8;
        const z = roomCenter.z + (Math.floor(deviceIndex / columns) - 0.5) * 0.8;
        const anchor = new THREE.Vector3(x, roomEntry.floorY + 1.15, z);
        pushOrthogonal(roomEntry.floorIndex, roomOutlet.anchor.clone(), anchor, roomOutlet.entity.id, roomEntry.floorY + roomEntry.wallHeight - 0.18);
        const controlledBy = device.switchId && this.electricEntries.get(device.switchId);
        if (controlledBy) { pushOrthogonal(roomEntry.floorIndex, controlledBy.anchor.clone(), anchor.clone(), controlledBy.entity.id, roomEntry.floorY + roomEntry.wallHeight - 0.18); }
      });
    }
    for (const entry of this.electricEntries.values()) {
      if (entry.kind !== 'outlet' || !entry.entity.parentId) { continue; }
      const parent = this.electricEntries.get(entry.entity.parentId);
      if (!parent || parent.floorIndex !== entry.floorIndex) { continue; }
      if (!entry.entity.circuitId) { pushOrthogonal(entry.floorIndex, parent.anchor.clone(), entry.anchor.clone(), entry.entity.parentId, entry.floorY + 2.65); }
    }
    for (const circuit of (this.model.electrical.circuits || [])) {
      const floorIndex = this.model.floors.findIndex((floor) => floor.id === circuit.floorId);
      const panel = this.electricEntries.get(circuit.panelId);
      if (floorIndex < 0 || !panel) { continue; }
      const floorY = panel.floorY + 2.55;
      const targets = [...this.electricEntries.values()].filter((entry) => entry.floorIndex === floorIndex && entry.entity.circuitId === circuit.id);
      if ((!circuit.route || circuit.route.length === 0) && targets.length) {
        const targetX = targets.reduce((sum, entry) => sum + entry.anchor.x, 0) / targets.length;
        const targetZ = targets.reduce((sum, entry) => sum + entry.anchor.z, 0) / targets.length;
        const floorRooms = [...this.roomEntries.values()].filter((entry) => entry.floorIndex === floorIndex);
        const spineZ = floorRooms.length ? floorRooms.reduce((sum, entry) => sum + entry.rectangle.centerZ, 0) / floorRooms.length : 0;
        circuit.route = [
          { x: panel.anchor.x, z: spineZ },
          { x: targetX, z: spineZ },
          { x: targetX, z: targetZ }
        ];
        circuit.autoRouted = true;
      }
      const route = (circuit.route || []).map((point) => new THREE.Vector3(point.x, floorY, point.z));
      const points = [panel.anchor.clone(), ...route];
      for (let index = 1; index < points.length; index += 1) { pushOrthogonal(floorIndex, points[index - 1], points[index], circuit.id, floorY); }
      const end = points[points.length - 1];
      for (const entry of this.electricEntries.values()) {
        if (entry.entity.circuitId === circuit.id) { pushOrthogonal(floorIndex, end.clone(), entry.anchor.clone(), circuit.id, floorY); }
      }
    }
    for (const [floorIndex, segments] of byFloor) {
      const floorEntry = this.floors[floorIndex];
      if (!floorEntry) { continue; }
      const positions = []; const colors = [];
      for (const segment of segments) { positions.push(segment.from.x, segment.from.y, segment.from.z, segment.to.x, segment.to.y, segment.to.z); colors.push(0, 0.6, 0.3, 0, 0.6, 0.3); }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }));
      lines.userData.ownMaterial = true;
      lines.userData.segments = segments;
      lines.renderOrder = 12;
      lines.visible = Boolean(this.connectionsVisible);
      floorEntry.group.add(lines);
      this.connectionLines.push(lines);
      this.connectionSegmentCount += segments.length;

      /* WebGL adi xətləri həmişə 1 piksel çəkir. Dörd paralel parlaq qat kabeli uzaqdan da görünən edir. */
      const haloOffsets = [[-0.1, 0], [0.1, 0], [0, -0.1], [0, 0.1]];
      for (const [offsetX, offsetZ] of haloOffsets) {
        const haloPositions = [];
        for (const segment of segments) {
          haloPositions.push(segment.from.x + offsetX, segment.from.y + 0.018, segment.from.z + offsetZ, segment.to.x + offsetX, segment.to.y + 0.018, segment.to.z + offsetZ);
        }
        const haloGeometry = new THREE.BufferGeometry();
        haloGeometry.setAttribute('position', new THREE.Float32BufferAttribute(haloPositions, 3));
        const halo = new THREE.LineSegments(haloGeometry, new THREE.LineBasicMaterial({ color: '#00e5ff', depthTest: false, depthWrite: false, transparent: true, opacity: 0.72 }));
        halo.userData.ownMaterial = true; halo.renderOrder = 13; halo.visible = Boolean(this.connectionsVisible);
        floorEntry.group.add(halo); this.connectionLines.push(halo);
      }
      const nodePositions = [];
      for (const segment of segments) { nodePositions.push(segment.from.x, segment.from.y + 0.03, segment.from.z, segment.to.x, segment.to.y + 0.03, segment.to.z); }
      const nodeGeometry = new THREE.BufferGeometry(); nodeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(nodePositions, 3));
      const nodes = new THREE.Points(nodeGeometry, new THREE.PointsMaterial({ color: '#fff36b', size: 0.24, sizeAttenuation: true, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 }));
      nodes.userData.ownMaterial = true; nodes.renderOrder = 14; nodes.visible = Boolean(this.connectionsVisible);
      floorEntry.group.add(nodes); this.connectionLines.push(nodes);
    }
    const elevators = this.model.building.elevators || {};
    if (Number(elevators.count) > 0 && this.coreGeometry) {
      const x = this.coreGeometry.left + this.coreGeometry.coreWidth * 0.775;
      const z = this.coreGeometry.frontZ + 0.4 + this.coreGeometry.shaftDepth * 0.5;
      const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 0.2, z), new THREE.Vector3(x, this.totalHeight(), z)]);
      const color = elevators.powerSource === 'city' ? '#43b7ff' : '#ffb000';
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
      line.userData.ownMaterial = true; line.renderOrder = 13; line.visible = Boolean(this.connectionsVisible);
      this.group.add(line); this.connectionLines.push(line);
    }
    if (this.electricStatus) { this.updateElectricStatus(this.electricStatus); }
  }
  setConnectionsVisible(visible) { this.connectionsVisible = visible; for (const lines of this.connectionLines || []) { lines.visible = visible; } }
  updateElectricStatus(status) {
    this.electricStatus = status;
    const palette = { ok: new THREE.Color('#12a150'), warn: new THREE.Color('#e3a008'), over: new THREE.Color('#e02424') };
    for (const lines of this.connectionLines || []) {
      if (!Array.isArray(lines.userData.segments)) { continue; }
      const colors = lines.geometry.attributes.color;
      lines.userData.segments.forEach((segment, index) => {
        const info = status.outlets[segment.targetId] || status.panels[segment.targetId];
        const color = palette[info ? info.status : 'ok'];
        colors.setXYZ(index * 2, color.r, color.g, color.b);
        colors.setXYZ(index * 2 + 1, color.r, color.g, color.b);
      });
      colors.needsUpdate = true;
    }
  }
  deviceBounds(deviceId) {
    const entry = this.deviceEntries.get(deviceId);
    if (!entry) { return null; }
    const floorEntry = this.floors[entry.floorIndex];
    const baseY = floorEntry ? floorEntry.currentY : 0;
    const xs = entry.positions.map((position) => position.x); const zs = entry.positions.map((position) => position.z);
    const minX = Math.min(...xs) - entry.size[0] / 2; const maxX = Math.max(...xs) + entry.size[0] / 2;
    const minZ = Math.min(...zs) - entry.size[2] / 2; const maxZ = Math.max(...zs) + entry.size[2] / 2;
    const first = entry.positions[0];
    const centerY = entry.item.mounting === 'ceiling' ? first.y - entry.size[1] / 2 : first.y + entry.size[1] / 2;
    return { center: new THREE.Vector3((minX + maxX) / 2, baseY + centerY, (minZ + maxZ) / 2), size: new THREE.Vector3(maxX - minX, entry.size[1], maxZ - minZ), rotation: entry.positions.length === 1 ? first.rotation : 0, floorIndex: entry.floorIndex };
  }
  electricBounds(id) {
    const entry = this.electricEntries.get(id);
    if (!entry) { return null; }
    const floorEntry = this.floors[entry.floorIndex];
    const baseY = floorEntry ? floorEntry.currentY : 0;
    return { center: new THREE.Vector3(entry.anchor.x, baseY + entry.floorY + entry.size[1] / 2, entry.anchor.z), size: new THREE.Vector3(entry.size[0], entry.size[1], entry.size[2]), rotation: Number(entry.entity.rotation) || 0, floorIndex: entry.floorIndex };
  }

  /* ---------- Plan divarları: hər divar açırımlarla (qapı, pəncərə) hissələrə bölünür ---------- */
  buildPlanWalls(floor, floorIndex, floorGroup, collector, wallParts, floorY, wallHeight) {
    const openings = floor.plan.openings || [];
    const glassParts = [];
    for (const wall of floor.plan.walls) {
      const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
      if (length < 0.05) { continue; }
      const angle = Math.atan2(wall.z2 - wall.z1, wall.x2 - wall.x1);
      const thickness = Number(wall.thickness) || WALL_THICKNESS;
      const height = Math.min(Number(wall.height) || wallHeight, wallHeight + 0.4);
      const directionX = (wall.x2 - wall.x1) / length;
      const directionZ = (wall.z2 - wall.z1) / length;
      const piece = (start, end, bottom, top) => {
        if (end - start < 0.01 || top - bottom < 0.01) { return; }
        const middle = (start + end) / 2;
        const geometry = new THREE.BoxGeometry(end - start, top - bottom, thickness);
        geometry.rotateY(-angle);
        geometry.translate(wall.x1 + directionX * middle, floorY + (bottom + top) / 2, wall.z1 + directionZ * middle);
        wallParts.push(geometry);
      };
      for (const part of wallPieces(wall, openings)) {
        if (part.kind === 'solid') { piece(part.start, part.end, 0, height); continue; }
        const opening = part.opening;
        const sill = part.kind === 'window' ? Number(opening.sill) || 0.9 : 0;
        const top = Math.min(height, sill + (Number(opening.height) || 2.2));
        piece(part.start, part.end, 0, sill);
        piece(part.start, part.end, top, height);
        const middle = (part.start + part.end) / 2;
        const centerX = wall.x1 + directionX * middle;
        const centerZ = wall.z1 + directionZ * middle;
        if (part.kind === 'door') {
          addInstance(collector, 'doorLeaf', centerX - directionX * (part.end - part.start) / 2 + directionZ * 0.35, floorY, centerZ - directionZ * (part.end - part.start) / 2 - directionX * 0.35, -angle - Math.PI / 2 + 0.6, (part.end - part.start) / 1.1, (top - sill) / 2.2, 1);
        } else {
          const glass = new THREE.PlaneGeometry(part.end - part.start, top - sill);
          glass.rotateY(-angle);
          glass.translate(centerX, floorY + (sill + top) / 2, centerZ);
          glassParts.push(glass);
        }
        /* Açırımın seçim qutusu */
        const pick = makePickMesh(part.end - part.start, top - sill, thickness + 0.25);
        pick.position.set(centerX, floorY + (sill + top) / 2, centerZ);
        pick.rotation.y = -angle;
        pick.userData = { entityKind: 'opening', entityId: opening.id, floorIndex, priority: 2 };
        floorGroup.add(pick);
        this.entityPickMeshes.push(pick);
      }
      /* Divarın seçim qutusu */
      const pick = makePickMesh(length, height, thickness + 0.18);
      pick.position.set((wall.x1 + wall.x2) / 2, floorY + height / 2, (wall.z1 + wall.z2) / 2);
      pick.rotation.y = -angle;
      pick.userData = { entityKind: 'wall', entityId: wall.id, floorIndex, priority: 1 };
      floorGroup.add(pick);
      this.entityPickMeshes.push(pick);
    }
    if (glassParts.length) {
      const glass = new THREE.Mesh(merge(glassParts), materials.interiorGlass);
      glass.renderOrder = 3;
      floorGroup.add(glass);
    }
  }

  /* Seçilmiş varlığın (divar, açırım) dünya koordinatında sərhədi */
  entityBounds(kind, id) {
    for (const floorEntry of this.floors) {
      const plan = floorEntry.floor.plan;
      if (!plan) { continue; }
      const baseY = (floorEntry.currentY ?? 0) + SLAB_THICKNESS;
      if (kind === 'wall') {
        const wall = plan.walls.find((item) => item.id === id);
        if (!wall) { continue; }
        const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
        return { center: new THREE.Vector3((wall.x1 + wall.x2) / 2, baseY + floorEntry.wallHeight / 2, (wall.z1 + wall.z2) / 2), size: new THREE.Vector3(length, floorEntry.wallHeight, (Number(wall.thickness) || WALL_THICKNESS) + 0.1), rotation: -Math.atan2(wall.z2 - wall.z1, wall.x2 - wall.x1), floorIndex: floorEntry.index };
      }
      if (kind === 'opening') {
        const opening = (plan.openings || []).find((item) => item.id === id);
        if (!opening) { continue; }
        const wall = plan.walls.find((item) => item.id === opening.wallId);
        if (!wall) { continue; }
        const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1) || 1;
        const sill = opening.kind === 'window' ? Number(opening.sill) || 0.9 : 0;
        const height = Number(opening.height) || 2.2;
        return { center: new THREE.Vector3(wall.x1 + (wall.x2 - wall.x1) * opening.offset / length, baseY + sill + height / 2, wall.z1 + (wall.z2 - wall.z1) * opening.offset / length), size: new THREE.Vector3(opening.width, height, 0.4), rotation: -Math.atan2(wall.z2 - wall.z1, wall.x2 - wall.x1), floorIndex: floorEntry.index };
      }
    }
    return null;
  }

  /* ---------- Korpuslar: hər biri ayrıca BuildingView (öz mərtəbələri), əsas binaya şüşə keçidlə birləşir ---------- */
  buildAnnexes(dimensions) {
    for (const view of this.annexViews || []) { view.dispose(); }
    this.annexViews = [];
    disposeObject(this.annexGroup);
    for (const annex of this.model.annexes || []) {
      const container = new THREE.Group();
      container.position.set(Number(annex.offset && annex.offset.x) || 0, 0, Number(annex.offset && annex.offset.z) || 0);
      container.rotation.y = Number(annex.rotation) || 0;
      this.annexGroup.add(container);
      const view = new BuildingView(container, { isAnnex: true });
      view.isNight = this.isNight;
      view.catalogIndex = this.catalogIndex;
      view.build({ building: { footprintWidth: annex.footprintWidth, footprintDepth: annex.footprintDepth, floorHeight: dimensions.floorHeight }, roomTypes: this.model.roomTypes, floors: annex.floors || [], site: { objects: [] }, annexes: [] });
      view.annex = annex;
      this.annexViews.push(view);
      const height = Math.max((annex.floors || []).length, 1) * dimensions.floorHeight;
      const pick = makePickMesh(annex.footprintWidth, height, annex.footprintDepth);
      pick.position.set(container.position.x, height / 2, container.position.z);
      pick.rotation.y = container.rotation.y;
      pick.userData = { entityKind: 'annex', entityId: annex.id, priority: 0 };
      this.annexGroup.add(pick);
      this.entityPickMeshes.push(pick);
      if (annex.link && annex.link.enabled !== false) { this.buildAnnexLink(annex, dimensions); }
    }
  }
  buildAnnexLink(annex, dimensions) {
    const { width, depth, floorHeight } = dimensions;
    const centerX = Number(annex.offset && annex.offset.x) || 0;
    const centerZ = Number(annex.offset && annex.offset.z) || 0;
    const linkWidth = Number(annex.link.width) || 4;
    const gapX = Math.abs(centerX) - width / 2 - annex.footprintWidth / 2;
    const gapZ = Math.abs(centerZ) - depth / 2 - annex.footprintDepth / 2;
    let geometry = null;
    let position = null;
    if (gapX > 0.2 && gapX >= gapZ) {
      const x = Math.sign(centerX) * (width / 2 + gapX / 2);
      const z = Math.max(-depth / 2 + linkWidth, Math.min(depth / 2 - linkWidth, centerZ));
      geometry = new THREE.BoxGeometry(gapX + 0.4, floorHeight - 0.4, linkWidth);
      position = new THREE.Vector3(x, (floorHeight - 0.4) / 2, z);
    } else if (gapZ > 0.2) {
      const z = Math.sign(centerZ) * (depth / 2 + gapZ / 2);
      const x = Math.max(-width / 2 + linkWidth, Math.min(width / 2 - linkWidth, centerX));
      geometry = new THREE.BoxGeometry(linkWidth, floorHeight - 0.4, gapZ + 0.4);
      position = new THREE.Vector3(x, (floorHeight - 0.4) / 2, z);
    }
    if (!geometry) { return; }
    const link = new THREE.Mesh(geometry, materials.interiorGlass);
    link.position.copy(position);
    link.renderOrder = 3;
    this.annexGroup.add(link);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(geometry.parameters.width + 0.3, 0.25, geometry.parameters.depth + 0.3), materials.slabEdge);
    roof.position.set(position.x, floorHeight - 0.25, position.z);
    roof.castShadow = true;
    this.annexGroup.add(roof);
  }
  dispose() { disposeObject(this.group); disposeObject(this.siteGroup); if (this.annexGroup) { disposeObject(this.annexGroup); } }

  /* ---------- Fasad ---------- */
  buildFacade(floorGroup, kind, floorIndex, dimensions, roomsOfFloor, innerLeft, innerFront) {
    const { width, depth, floorHeight } = dimensions;
    const sides = [
      { normal: new THREE.Vector3(0, 0, 1), length: width, centerX: 0, centerZ: depth / 2, alongX: true },
      { normal: new THREE.Vector3(0, 0, -1), length: width, centerX: 0, centerZ: -depth / 2, alongX: true },
      { normal: new THREE.Vector3(1, 0, 0), length: depth, centerX: width / 2, centerZ: 0, alongX: false },
      { normal: new THREE.Vector3(-1, 0, 0), length: depth, centerX: -width / 2, centerZ: 0, alongX: false }
    ];
    const facadeSides = [];
    const panesByRoom = [];
    const bandHeight = 0.85;
    const glassBottom = SLAB_THICKNESS + 0.5;
    const glassTop = floorHeight - 0.05;
    const glassHeight = glassTop - glassBottom;

    for (const side of sides) {
      const sideGroup = new THREE.Group();
      function placeAlong(along, offset) {
        return side.alongX ? [along, side.centerZ + side.normal.z * offset] : [side.centerX + side.normal.x * offset, along];
      }
      if (kind === 'roof') {
        const parapetHeight = 1.2;
        const parapet = new THREE.Mesh(side.alongX ? new THREE.BoxGeometry(side.length + 0.3, parapetHeight, 0.3) : new THREE.BoxGeometry(0.3, parapetHeight, side.length + 0.3), materials.parapet);
        parapet.position.set(side.centerX, SLAB_THICKNESS + parapetHeight / 2, side.centerZ);
        parapet.castShadow = true;
        sideGroup.add(parapet);
        const coping = new THREE.Mesh(side.alongX ? new THREE.BoxGeometry(side.length + 0.5, 0.1, 0.5) : new THREE.BoxGeometry(0.5, 0.1, side.length + 0.5), materials.slabEdge);
        coping.position.set(side.centerX, SLAB_THICKNESS + parapetHeight + 0.05, side.centerZ);
        sideGroup.add(coping);
        floorGroup.add(sideGroup);
        facadeSides.push({ group: sideGroup, normal: side.normal, kind });
        continue;
      }
      /* Fasad çərçivəsi: zolaq (spandrel), kənar, profillər, finlər, transom — hamısı bir meshdə (rənglər təpədə) */
      const frameParts = [];
      const sizeAlong = (along, across, height) => (side.alongX ? [along, height, across] : [across, height, along]);
      function framePart(along, across, height, centerAlong, offset, centerY, color) {
        const [sizeX, sizeY, sizeZ] = sizeAlong(along, across, height);
        const [x, z] = side.alongX ? [centerAlong, side.centerZ + side.normal.z * offset] : [side.centerX + side.normal.x * offset, centerAlong];
        frameParts.push({ geometry: boxPart(sizeX, sizeY, sizeZ, x, centerY, z), color });
      }
      framePart(side.length + 0.36, 0.18, bandHeight, 0, 0.12, bandHeight / 2 - 0.1, kind === 'basement' ? '#c9c2b4' : kind === 'underground' ? '#8f949a' : '#2b3340');
      framePart(side.length + 0.42, 0.3, 0.08, 0, 0.14, bandHeight - 0.1, '#b9bec5');

      const bayCount = Math.max(2, Math.round(side.length / MULLION_SPACING));
      const bayWidth = side.length / bayCount;
      const paneEntries = [];
      if (kind === 'underground') {
        /* Yeraltı mərtəbə: pəncərəsiz beton divar */
        framePart(side.length, 0.35, floorHeight - bandHeight, 0, 0, bandHeight + (floorHeight - bandHeight) / 2 - 0.1, '#8f949a');
      } else if (kind === 'basement') {
        /* Daş sokl + dar pəncərə zolağı */
        framePart(side.length, 0.35, floorHeight - bandHeight, 0, 0, bandHeight + (floorHeight - bandHeight) / 2 - 0.1, '#c9c2b4');
        for (let bayIndex = 1; bayIndex < bayCount - 1; bayIndex += 2) {
          paneEntries.push({ along: -side.length / 2 + (bayIndex + 0.5) * bayWidth, width: bayWidth * 1.6, height: 0.7, y: floorHeight - 1.0, offset: 0.2 });
        }
      } else {
        const glass = new THREE.Mesh(new THREE.PlaneGeometry(side.length, glassHeight), materials.glass);
        glass.position.set(side.centerX, glassBottom + glassHeight / 2, side.centerZ);
        glass.rotation.y = side.alongX ? (side.normal.z > 0 ? 0 : Math.PI) : (side.normal.x > 0 ? Math.PI / 2 : -Math.PI / 2);
        glass.renderOrder = 3;
        sideGroup.add(glass);
        for (let mullionIndex = 0; mullionIndex <= bayCount; mullionIndex += 1) {
          const along = -side.length / 2 + mullionIndex * bayWidth;
          framePart(0.07, 0.14, glassHeight, along, 0.02, glassBottom + glassHeight / 2, '#262c35');
          if (mullionIndex % 3 === 0) { framePart(0.12, 0.55, glassHeight + bandHeight, along, 0.3, glassBottom + glassHeight / 2 - bandHeight / 2 + 0.2, '#c8ccd2'); }
          if (mullionIndex < bayCount) { paneEntries.push({ along: along + bayWidth / 2, width: bayWidth - 0.08, height: glassHeight - 0.25, y: glassBottom + glassHeight / 2 - 0.05, offset: -0.35 }); }
        }
        framePart(side.length, 0.14, 0.07, 0, 0, glassBottom + 0.95, '#262c35');
      }
      const frame = new THREE.Mesh(mergeColored(frameParts), facadeFrameMaterial);
      frame.castShadow = true;
      frame.receiveShadow = true;
      sideGroup.add(frame);
      /* Pəncərə "işığı" (otağın vəziyyətinə görə yanır) — hər bay üçün instans, otağa bağlı */
      if (paneEntries.length) {
        const panes = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), materials.windowLight, paneEntries.length);
        panes.userData.sharedResources = false;
        const paneRoomIds = [];
        paneEntries.forEach((pane, paneIndex) => {
          const [x, z] = placeAlong(pane.along, pane.offset);
          temporaryObject.position.set(x, pane.y, z);
          temporaryObject.rotation.set(0, side.alongX ? 0 : Math.PI / 2, 0);
          temporaryObject.scale.set(pane.width, pane.height, 1);
          temporaryObject.updateMatrix();
          panes.setMatrixAt(paneIndex, temporaryObject.matrix);
          panes.setColorAt(paneIndex, new THREE.Color('#1b2430'));
          /* Bu bayın arxasındakı otaq */
          const probeX = x - side.normal.x * 1.5;
          const probeZ = z - side.normal.z * 1.5;
          const owner = roomsOfFloor.find((entry) => Math.abs(probeX - entry.rectangle.centerX) <= entry.rectangle.width / 2 + 0.6 && Math.abs(probeZ - entry.rectangle.centerZ) <= entry.rectangle.depth / 2 + 0.6);
          paneRoomIds.push(owner ? owner.room.id : null);
        });
        panes.instanceColor.needsUpdate = true;
        panes.renderOrder = 1;
        sideGroup.add(panes);
        panesByRoom.push({ mesh: panes, roomIds: paneRoomIds });
      }
      floorGroup.add(sideGroup);
      facadeSides.push({ group: sideGroup, normal: side.normal, kind });
    }
    return { sides: facadeSides, panes: panesByRoom };
  }

  /* ---------- Giriş: kanopi, şüşə qapılar, sütunlar ---------- */
  buildEntrance(floorGroup, dimensions) {
    const { depth, floorHeight } = dimensions;
    const entrance = this.entranceSettings();
    const frontZ = depth / 2;
    const entranceWidth = entrance.width;
    const centerX = entrance.x;
    if (entrance.canopy) {
      const canopyDepth = entrance.canopyDepth;
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(entranceWidth + 4, 0.35, canopyDepth), materials.canopy);
      canopy.position.set(centerX, floorHeight - 0.3, frontZ + canopyDepth / 2);
      canopy.castShadow = true;
      floorGroup.add(canopy);
      const canopyEdge = new THREE.Mesh(new THREE.BoxGeometry(entranceWidth + 4.1, 0.08, 0.1), new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff2d8', emissiveIntensity: 0.6 }));
      canopyEdge.userData.ownMaterial = true;
      canopyEdge.position.set(centerX, floorHeight - 0.48, frontZ + canopyDepth);
      floorGroup.add(canopyEdge);
      this.canopyLight = canopyEdge;
      for (const x of [-entranceWidth / 2 - 1, entranceWidth / 2 + 1]) {
        const column = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, floorHeight - 0.6, 16), materials.canopy);
        column.position.set(centerX + x, SLAB_THICKNESS + (floorHeight - 0.6) / 2, frontZ + canopyDepth - 0.6);
        column.castShadow = true;
        floorGroup.add(column);
      }
      const sign = new THREE.Mesh(new THREE.BoxGeometry(Math.min(7, entranceWidth), 0.6, 0.12), materials.mullion);
      sign.position.set(centerX, floorHeight - 0.05, frontZ + canopyDepth + 0.02);
      floorGroup.add(sign);
    } else { this.canopyLight = null; }
    /* Qapılar: şüşə taylar + çərçivə */
    const doorCount = Math.max(1, Math.min(8, Math.round(entrance.doors)));
    const doorSpan = doorCount * 2;
    const frameParts = [];
    for (let doorIndex = 0; doorIndex <= doorCount; doorIndex += 1) { frameParts.push(boxPart(0.1, 2.8, 0.16, centerX - doorSpan / 2 + doorIndex * 2, SLAB_THICKNESS + 1.4, frontZ + 0.15)); }
    frameParts.push(boxPart(doorSpan + 0.2, 0.14, 0.16, centerX, SLAB_THICKNESS + 2.85, frontZ + 0.15));
    floorGroup.add(new THREE.Mesh(merge(frameParts), materials.mullion));
    const doorGlass = new THREE.Mesh(new THREE.PlaneGeometry(doorSpan, 2.8), new THREE.MeshPhysicalMaterial({ color: '#bcd7ee', roughness: 0.05, transparent: true, opacity: 0.4, metalness: 0.2 }));
    doorGlass.userData.ownMaterial = true;
    doorGlass.position.set(centerX, SLAB_THICKNESS + 1.4, frontZ + 0.17);
    floorGroup.add(doorGlass);
    /* Hava pərdəsi qapıların üstündə (enerji işlədən cihaz) */
    if (entrance.airCurtain) {
      const curtainCount = Math.max(1, Math.round(doorSpan / 2));
      for (let index = 0; index < curtainCount; index += 1) {
        const curtain = new THREE.Mesh(furnitureKinds.airCurtain.geometry, furnitureKinds.airCurtain.material);
        curtain.userData.sharedResources = true;
        curtain.position.set(centerX - doorSpan / 2 + 1 + index * 2, SLAB_THICKNESS + 3.05, frontZ + 0.35);
        curtain.scale.x = 1.9 / 1.8;
        floorGroup.add(curtain);
      }
    }
    /* Girişin seçim qutusu (redaktə rejimi) */
    const pickDepth = (entrance.canopy ? entrance.canopyDepth : 2) + 8;
    const pick = makePickMesh(entranceWidth + 4, floorHeight, pickDepth);
    pick.position.set(centerX, floorHeight / 2, frontZ + pickDepth / 2);
    pick.userData = { entityKind: 'entrance', entityId: 'entrance', priority: 0 };
    floorGroup.add(pick);
    this.entityPickMeshes.push(pick);
  }
  entranceSettings() {
    const entrance = (this.model.building && this.model.building.entrance) || {};
    return {
      x: Number(entrance.x) || 0, width: Math.max(4, Number(entrance.width) || 12), canopy: entrance.canopy !== false, canopyDepth: Math.max(2, Number(entrance.canopyDepth) || 6),
      stairs: entrance.stairs !== false, ramp: entrance.ramp !== false, airCurtain: entrance.airCurtain !== false, doors: Number(entrance.doors) || 4
    };
  }

  /* ---------- Dam: su çəni, antena, işıq fənərləri, egzoz fanları ---------- */
  buildRoofExtras(floorGroup, roomsOfFloor, dimensions) {
    const collector = createCollector();
    const freeRoom = roomsOfFloor.find((entry) => resolveVisualStyle(entry.room) === 'none') || roomsOfFloor[roomsOfFloor.length - 1];
    if (!freeRoom) { return; }
    const rectangle = freeRoom.rectangle;
    const baseY = SLAB_THICKNESS;
    addInstance(collector, 'waterTank', rectangle.centerX - rectangle.width * 0.25, baseY, rectangle.centerZ - rectangle.depth * 0.2);
    addInstance(collector, 'antenna', rectangle.centerX + rectangle.width * 0.3, baseY, rectangle.centerZ - rectangle.depth * 0.3);
    for (const [u, v] of [[0.1, 0.2], [-0.15, 0.25], [0.25, 0.1]]) { addInstance(collector, 'skylight', rectangle.centerX + rectangle.width * u, baseY, rectangle.centerZ + rectangle.depth * v); }
    const fanSpots = [[-0.3, 0.32], [0.0, -0.32], [0.32, 0.32]];
    for (const [u, v] of fanSpots) {
      const x = rectangle.centerX + rectangle.width * u;
      const z = rectangle.centerZ + rectangle.depth * v;
      addInstance(collector, 'roofFanBase', x, baseY, z);
      const blades = new THREE.Mesh(fanBladeGeometry, fanBladeMaterial);
      blades.userData.sharedResources = true;
      blades.position.set(x, baseY + 0.92, z);
      blades.scale.setScalar(0.85);
      floorGroup.add(blades);
      this.fanObjects.push({ mesh: blades, roomId: null, speed: 3 });
    }
    buildInstancedMeshes(collector, floorGroup, true);
  }

  /* ---------- Anomaliya effektləri (gizli yaradılır, vəziyyətə görə görünür) ---------- */
  createAnomalyEffects(entry) {
    const { rectangle, wallHeight, floorY, room } = entry;
    const width = Math.max(rectangle.width - 0.4, 0.4);
    const depth = Math.max(rectangle.depth - 0.4, 0.4);
    const shellMaterial = createAlertShellMaterial('#ffc400');
    const shell = new THREE.Mesh(new THREE.BoxGeometry(width, wallHeight + 0.2, depth), shellMaterial);
    shell.userData.ownMaterial = true;
    shell.position.set(rectangle.centerX, floorY + (wallHeight + 0.2) / 2, rectangle.centerZ);
    shell.renderOrder = 4;
    shell.visible = false;
    entry.floorGroup.add(shell);

    const glowMaterial = new THREE.MeshBasicMaterial({ color: '#ffc400', transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending });
    const floorGlow = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), glowMaterial);
    floorGlow.userData.ownMaterial = true;
    floorGlow.rotation.x = -Math.PI / 2;
    floorGlow.position.set(rectangle.centerX, floorY + 0.07, rectangle.centerZ);
    floorGlow.visible = false;
    entry.floorGroup.add(floorGlow);

    /* Hissəciklər: say otağın sahəsinə görə */
    const particleCount = Math.round(Math.min(320, Math.max(50, width * depth / 4)));
    const positions = new Float32Array(particleCount * 3);
    const seeds = new Float32Array(particleCount);
    let seed = (room.id.length * 9301 + 49297) % 233280;
    function random() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
    for (let index = 0; index < particleCount; index += 1) {
      positions[index * 3] = rectangle.centerX + (random() - 0.5) * width * 0.9;
      positions[index * 3 + 1] = floorY + 0.2;
      positions[index * 3 + 2] = rectangle.centerZ + (random() - 0.5) * depth * 0.9;
      seeds[index] = random();
    }
    const particleGeometry = new THREE.BufferGeometry();
    particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    particleGeometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
    const particles = new THREE.Points(particleGeometry, this.particleMaterials.heating);
    particles.frustumCulled = false;
    particles.visible = false;
    particles.renderOrder = 5;
    entry.floorGroup.add(particles);

    /* Ehtimal olunan avadanlığın sarı konturu */
    let outline = null;
    if (entry.equipmentBoxes.length > 0) {
      const edgeParts = entry.equipmentBoxes.map((box) => {
        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(box.width, box.height, box.depth));
        edges.translate(box.x, box.y, box.z);
        return edges;
      });
      const outlineMaterial = new THREE.LineBasicMaterial({ color: '#ffb300', transparent: true, opacity: 1 });
      outline = new THREE.LineSegments(merge(edgeParts), outlineMaterial);
      outline.userData.ownMaterial = true;
      outline.visible = false;
      entry.floorGroup.add(outline);
    }

    const labelElement = document.createElement('div');
    labelElement.className = 'zone-tag';
    const label = new CSS2DObject(labelElement);
    label.position.set(rectangle.centerX, floorY + wallHeight + 1.0, rectangle.centerZ);
    label.visible = false;
    entry.floorGroup.add(label);
    entry.effects = { shell, shellMaterial, floorGlow, glowMaterial, particles, outline, label, labelElement };
  }

  /* Otaq vəziyyətləri: { roomId: { active, severity 0..1, effect, label, lit 0..1 } } */
  applyRoomStates(states) {
    this.roomStates = states || {};
    for (const entry of this.roomEntries.values()) {
      const state = this.roomStates[entry.room.id] || {};
      const effects = entry.effects;
      if (effects) {
        const active = Boolean(state.active);
        const severity = Math.min(Math.max(state.severity || 0, 0), 1);
        effects.shell.visible = active;
        effects.floorGlow.visible = active;
        /* Ən böyük israfın ehtimal yeri — parlaq sarı, sürətli nəbz; kiçik israf — solğun sarı, yavaş nəbz */
        const isMajor = state.tier !== 'minor';
        const tierColor = isMajor ? TIER_COLORS.major : TIER_COLORS.minor;
        effects.isMajor = isMajor;
        effects.shellMaterial.uniforms.color.value.set(tierColor);
        effects.glowMaterial.color.set(tierColor);
        effects.shellMaterial.uniforms.strength.value = isMajor ? 0.85 + severity * 0.45 : 0.3;
        effects.shellMaterial.uniforms.speed.value = isMajor ? 1.5 : 0.45;
        const effectName = state.effect || 'none';
        const particleMaterial = this.particleMaterials[effectName];
        effects.particles.visible = active && Boolean(particleMaterial);
        if (particleMaterial) { effects.particles.material = particleMaterial; }
        if (effects.outline) { effects.outline.visible = active; }
        effects.label.visible = active && Boolean(state.label);
        if (state.label && effects.labelHtml !== state.label) { effects.labelElement.innerHTML = state.label; effects.labelHtml = state.label; }
        effects.labelElement.classList.toggle('minor', state.labelTier === 'minor');
        effects.severity = severity;
      }
    }
    for (const fan of this.fanObjects) {
      const state = fan.roomId ? this.roomStates[fan.roomId] : null;
      fan.speed = state && state.active ? 16 : (fan.roomId ? 2.2 : 3);
    }
    this.updateLighting();
  }

  /* Küçə fənərləri: gecə yanır; "street" qrupu söndürülübsə və ya fənər şəhər xəttindədirsə də eyni məntiq (görünüş) */
  updateStreetLamps() {
    if (this.facadeLightMesh) {
      const facadeOn = !(this.lightGroupsOff && this.lightGroupsOff.has('facade'));
      for (let index = 0; index < this.facadeLightMesh.count; index += 1) { this.facadeLightMesh.setColorAt(index, new THREE.Color(facadeOn ? '#fff0d0' : '#2a2d33').multiplyScalar(facadeOn ? 4 : 1)); }
      this.facadeLightMesh.instanceColor.needsUpdate = true;
    }
    if (this.facadeGlow) { this.facadeGlow.visible = !(this.lightGroupsOff && this.lightGroupsOff.has('facade')); }
    if (this.canopyLight) { this.canopyLight.material.emissiveIntensity = !(this.lightGroupsOff && this.lightGroupsOff.has('entrance')) ? 3 : 0.1; }
    if (!this.lampHeads) { return; }
    const groupOn = !(this.lightGroupsOff && this.lightGroupsOff.has('street'));
    for (let index = 0; index < this.lampHeads.count; index += 1) {
      const ownerId = this.lampOwners[index];
      const lamp = (this.model.site.objects || []).find((object) => object.id === ownerId);
      const on = groupOn && lamp && lamp.isOn !== false;
      const color = on && lamp.powerSource === 'city' ? '#b7ddff' : on ? '#ffd9a0' : '#5b5f66';
      this.lampHeads.setColorAt(index, new THREE.Color(color).multiplyScalar(on ? 3.2 : 1));
    }
    this.lampHeads.instanceColor.needsUpdate = true;
    for (const effect of this.streetPointLights || []) {
      const lamp = (this.model.site.objects || []).find((object) => object.id === effect.ownerId);
      const on = groupOn && lamp && lamp.isOn !== false;
      /* visible=false işıq sayını dəyişir → bütün şeyderlər yenidən kompilyasiya; yalnız intensity dəyişir */
      if (effect.light) { effect.light.intensity = on ? (this.isNight ? 65 : 38) : 0; }
      /* Hovuz həmişə görünür (yükləmədə kompilyasiya olunur); söndürüləndə yalnız opacity 0 — ilk klikdə şeyder kompilyasiyası olmur */
      effect.pool.material.opacity = on ? (this.isNight ? 0.3 : 0.16) : 0;
    }
  }
  /* Gecə gözləmə yükü (cihaz modeli, simulyasiya): işləyən cihazların yerində mavi nöqtələr (dünya koordinatı) */
  setStandbyMarkers(points) {
    if (!this.standbyMarkers) {
      this.standbyMarkers = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: '#2f7bff', size: 9, sizeAttenuation: false, depthTest: false, transparent: true }));
      this.standbyMarkers.renderOrder = 25;
      this.scene.add(this.standbyMarkers);
    }
    const positions = new Float32Array(points.length * 3);
    points.forEach((point, index) => { positions[index * 3] = point.x; positions[index * 3 + 1] = point.y; positions[index * 3 + 2] = point.z; });
    this.standbyMarkers.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.standbyMarkers.geometry.computeBoundingSphere();
    this.standbyMarkers.visible = points.length > 0;
  }
  setLightGroupsOff(groups) { this.lightGroupsOff = new Set(groups || []); for (const view of this.annexViews || []) { view.lightGroupsOff = this.lightGroupsOff; view.updateLighting(); } this.updateLighting(); this.updateStreetLamps(); }

  setNight(isNight) {
    this.isNight = isNight;
    for (const view of this.annexViews || []) { view.setNight(isNight); }
    this.updateLighting();
    if (this.canopyLight) { this.canopyLight.material.emissiveIntensity = isNight ? 3 : 0.5; }
    if (this.plazaLines) { this.plazaLines.material.opacity = isNight ? 0.08 : 0.6; }
    this.updateStreetLamps();
  }

  /* Tavan işıqları və pəncərələr: gündüz — insan olan otaqlar sakit işıqlı; gecə — yalnız "lit" otaqlar parlaq yanır */
  roomLightColor(roomId, forWindow) {
    const state = this.roomStates[roomId] || {};
    const manual = this.manualRoomLightOverrides && Object.prototype.hasOwnProperty.call(this.manualRoomLightOverrides, roomId) ? this.manualRoomLightOverrides[roomId] : null;
    if (manual === false) { return temporaryColor.set(forWindow ? '#080b10' : '#202226'); }
    if (manual === true) { return temporaryColor.set(forWindow ? '#ffe3a1' : '#fff4c7').multiplyScalar(forWindow ? 2.4 : 4.2); }
    const lit = state.lit ?? 0;
    if (this.isNight) {
      if (lit <= 0.01) { return temporaryColor.set(forWindow ? '#0c1118' : '#15181d'); }
      const warm = state.active ? new THREE.Color('#ffb070') : new THREE.Color('#ffe0b0');
      return temporaryColor.copy(warm).multiplyScalar(0.35 + lit * (forWindow ? 1.15 : 1.6));
    }
    if (lit <= 0.01) { return temporaryColor.set(forWindow ? '#1d2834' : '#3a3f46'); }
    return temporaryColor.set(forWindow ? '#7f93a6' : '#f4f7ff').multiplyScalar(forWindow ? 0.55 + lit * 0.3 : 1.0 + lit * 0.6);
  }

  /* PERF-2: refresh() bir neçə metod çağırır (setNight, applyRoomStates, setManualRoomLights) və hər biri
     updateLighting-i ayrıca işlədirdi (3 × ~12 ms). Batch daxilində yalnız bayraq qoyulur, sonda bir dəfə işləyir. */
  beginLightingBatch() { this.lightingBatchDepth = (this.lightingBatchDepth || 0) + 1; }
  endLightingBatch() {
    this.lightingBatchDepth = Math.max(0, (this.lightingBatchDepth || 0) - 1);
    if (this.lightingBatchDepth === 0 && this.lightingDirty) { this.lightingDirty = false; this.updateLighting(); }
  }
  updateLighting() {
    if (this.lightingBatchDepth) { this.lightingDirty = true; return; }
    /* Hər nüsxə üçün roomLightColor (sətir rəng parse-i ilə) çağırmaq əvəzinə: otaq başına bir dəfə hesablanır */
    const colorCache = new Map();
    const roomColor = (roomId, forWindow) => {
      const key = forWindow ? 'w|' + roomId : 'r|' + roomId;
      let color = colorCache.get(key);
      if (!color) { color = this.roomLightColor(roomId, forWindow).clone(); colorCache.set(key, color); }
      return color;
    };
    for (const floorEntry of this.floors) {
      const lights = floorEntry.ceilingLights;
      if (lights) {
        lights.userData.roomIds.forEach((roomId, index) => {
          const entry = this.roomEntries.get(roomId);
          const group = entry && (entry.room.typeId === 'corridor' || entry.room.typeId === 'parking') ? (entry.room.typeId === 'parking' ? 'parking' : 'corridors') : 'rooms';
          const off = this.lightGroupsOff && this.lightGroupsOff.has(group);
          lights.setColorAt(index, off ? temporaryColor.set('#202226') : roomColor(roomId, false));
        });
        lights.instanceColor.needsUpdate = true;
      }
      for (const deviceMesh of floorEntry.deviceLights || []) {
        const groups = deviceMesh.userData.lightGroups || [];
        deviceMesh.userData.roomIds.forEach((roomId, index) => {
          const group = groups[index];
          const off = group && this.lightGroupsOff && this.lightGroupsOff.has(group);
          deviceMesh.setColorAt(index, off ? temporaryColor.set('#2a2d33') : roomColor(roomId, false));
        });
        deviceMesh.instanceColor.needsUpdate = true;
      }
      for (const paneGroup of floorEntry.facade.panes) {
        paneGroup.roomIds.forEach((roomId, index) => {
          /* Real binada hər pəncərə yanmır: sabit psevdo-təsadüfi ~25% pəncərə sönük qalır */
          const unlitPane = this.isNight && ((index * 2654435761 + floorEntry.index * 97) >>> 0) % 100 < 25;
          const color = roomId && !unlitPane ? roomColor(roomId, true) : temporaryColor.set(this.isNight ? '#0b0f15' : '#1d2834');
          paneGroup.mesh.setColorAt(index, color);
        });
        paneGroup.mesh.instanceColor.needsUpdate = true;
      }
    }
    this.updateManualRoomGlow();
  }
  /* Əl ilə yandırılmış otaqlar. Əvvəl hər otaq üçün ayrıca THREE.PointLight + parıltı meshi yaradılırdı: işıq sayı
     dəyişəndə (20 → 131) bütün materialların şeyderi yenidən kompilyasiya olunurdu və "Hamısını yandır" səhifəni ~80 s
     dondururdu. İndi real işıq yoxdur: hər mərtəbədə bir InstancedMesh (otaq başına bir parıltı nüsxəsi), yandır/söndür
     yalnız nüsxə rəngidir (additiv qarışmada qara = görünməz) — klik başına bir bufer yenilənməsi, işıq sayı sabitdir. */
  setManualRoomLights(overrides) {
    this.manualRoomLightOverrides = { ...(overrides || {}) };
    this.updateLighting();
  }
  ensureManualRoomGlow() {
    if (this.manualRoomGlow && this.manualRoomGlow.source === this.roomEntries && this.manualRoomGlow.size === this.roomEntries.size) { return this.manualRoomGlow; }
    if (this.manualRoomGlow) { for (const { mesh } of this.manualRoomGlow.meshes) { mesh.parent && mesh.parent.remove(mesh); mesh.geometry.dispose(); } }
    const byFloorGroup = new Map();
    for (const [roomId, entry] of this.roomEntries) {
      if (!entry.floorGroup) { continue; }
      if (!byFloorGroup.has(entry.floorGroup)) { byFloorGroup.set(entry.floorGroup, []); }
      byFloorGroup.get(entry.floorGroup).push([roomId, entry]);
    }
    if (!this.manualRoomGlowMaterial) {
      this.manualRoomGlowMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    }
    const meshes = [];
    for (const [floorGroup, rooms] of byFloorGroup) {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.12, 1), this.manualRoomGlowMaterial, rooms.length);
      mesh.renderOrder = 4;
      mesh.userData.roomIds = rooms.map(([roomId]) => roomId);
      rooms.forEach(([, entry], index) => {
        temporaryObject.position.set(entry.center.x, entry.floorY + 0.12, entry.center.z);
        temporaryObject.rotation.set(0, 0, 0);
        temporaryObject.scale.set(Math.max(0.5, entry.rectangle.width - 0.35), 1, Math.max(0.5, entry.rectangle.depth - 0.35));
        temporaryObject.updateMatrix();
        mesh.setMatrixAt(index, temporaryObject.matrix);
        mesh.setColorAt(index, temporaryColor.set(0, 0, 0));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      floorGroup.add(mesh);
      meshes.push({ mesh });
    }
    this.manualRoomGlow = { source: this.roomEntries, size: this.roomEntries.size, meshes };
    return this.manualRoomGlow;
  }
  updateManualRoomGlow() {
    const overrides = this.manualRoomLightOverrides || {};
    /* Yükləmədə yaradılır (hamısı qara = görünməz): şeyder ilk klikdə yox, ilk kadrda kompilyasiya olunur */
    const glow = this.ensureManualRoomGlow();
    const strength = this.isNight ? 0.34 : 0.22;
    const lit = new THREE.Color('#ffd36b').multiplyScalar(strength);
    for (const { mesh } of glow.meshes) {
      mesh.userData.roomIds.forEach((roomId, index) => {
        const entry = this.roomEntries.get(roomId);
        const group = entry && (entry.room.typeId === 'corridor' || entry.room.typeId === 'parking') ? (entry.room.typeId === 'parking' ? 'parking' : 'corridors') : 'rooms';
        const on = overrides[roomId] === true && !(this.lightGroupsOff && this.lightGroupsOff.has(group));
        mesh.setColorAt(index, on ? lit : temporaryColor.set(0, 0, 0));
      });
      mesh.instanceColor.needsUpdate = true;
    }
  }

  /* ---------- Görünüş rejimləri (mərtəbələrin hədəf mövqeyi) ---------- */
  setLayout(viewMode, explode, selectedFloorIndex) {
    this.layout = { viewMode, explode, selectedFloorIndex };
    this.applyLayout(false);
    if (!this.options.isAnnex && this.effectiveGroundMode() !== this.appliedGroundMode) { this.applyGroundMode(); }
  }
  /* Yeraltı mərtəbələr (level < 0) yerin altına düşür: 0-cı səviyyə y = 0-dadır */
  floorBaseY(floorIndex) {
    const { floorHeight } = this.dimensions();
    const gap = this.layout.viewMode === 'exploded' ? this.layout.explode : 0;
    return (floorIndex - (this.undergroundCount || 0)) * (floorHeight + gap);
  }
  applyLayout(instant) {
    const { viewMode, selectedFloorIndex } = this.layout;
    for (const floorEntry of this.floors) {
      let targetY = this.floorBaseY(floorEntry.index);
      const liftAway = viewMode === 'floor' && selectedFloorIndex >= 0 && floorEntry.index > selectedFloorIndex;
      if (liftAway) { targetY += 70 + (floorEntry.index - selectedFloorIndex) * 6; }
      floorEntry.targetY = targetY;
      floorEntry.liftAway = liftAway;
      if (instant || floorEntry.currentY === null) { floorEntry.currentY = targetY; }
      if (!liftAway) { floorEntry.group.visible = true; }
      floorEntry.label.visible = viewMode === 'exploded';
    }
  }
  totalHeight() {
    const { floorHeight } = this.dimensions();
    return Math.max(this.floorBaseY(Math.max(this.floors.length - 1, 0)) + floorHeight, floorHeight);
  }
  roomWorldCenter(roomId) {
    const entry = this.roomEntries.get(roomId);
    if (!entry) { return null; }
    const floorEntry = this.floors[entry.floorIndex];
    const y = (floorEntry ? floorEntry.targetY : 0) + entry.center.y;
    return new THREE.Vector3(entry.center.x, y, entry.center.z);
  }
  roomSize(roomId) {
    const entry = this.roomEntries.get(roomId);
    return entry ? Math.max(entry.rectangle.width, entry.rectangle.depth) : 10;
  }
  /* W1-5: görünən mərtəbələrdəki cihaz seçim qutuları (hover etiketi üçün) */
  visibleDevicePickMeshes() {
    return this.entityPickMeshes.filter((mesh) => {
      if (mesh.userData.entityKind !== 'device') { return false; }
      const floorEntry = this.floors[mesh.userData.floorIndex];
      return floorEntry && floorEntry.group.visible && !floorEntry.liftAway && !(this.hiddenFloorIds && this.hiddenFloorIds.has(floorEntry.floor.id));
    });
  }
  visiblePickMeshes() {
    return this.pickMeshes.filter((mesh) => {
      const floorEntry = this.floors[mesh.userData.floorIndex];
      return floorEntry && floorEntry.group.visible && !floorEntry.liftAway && !(this.hiddenFloorIds && this.hiddenFloorIds.has(floorEntry.floor.id));
    });
  }
  setHover(roomId) { this.placeOutline(this.hoverOutline, roomId, null); }
  setSelected(roomId) { this.placeOutline(this.selectOutline, roomId, this.selectFill); }
  placeOutline(outline, roomId, fill) {
    const entry = roomId ? this.roomEntries.get(roomId) : null;
    outline.visible = Boolean(entry);
    if (fill) { fill.visible = Boolean(entry); }
    if (!entry) { outline.userData.roomId = null; return; }
    outline.userData.roomId = roomId;
    outline.scale.set(entry.rectangle.width - 0.12, entry.wallHeight + 0.15, entry.rectangle.depth - 0.12);
    if (fill) { fill.scale.copy(outline.scale); fill.userData.roomId = roomId; }
  }

  /* ---------- Hər kadr ---------- */
  update(time, delta, camera, controlsTarget) {
    for (const floorEntry of this.floors) {
      const difference = floorEntry.targetY - floorEntry.currentY;
      if (Math.abs(difference) > 0.001) { this.shadowsDirty = true; }
      floorEntry.currentY += difference * Math.min(1, delta * 6);
      if (Math.abs(difference) < 0.01) { floorEntry.currentY = floorEntry.targetY; }
      floorEntry.group.position.y = floorEntry.currentY;
      if (floorEntry.liftAway && Math.abs(floorEntry.targetY - floorEntry.currentY) < 25) { floorEntry.group.visible = false; }
      if (this.hiddenFloorIds && this.hiddenFloorIds.has(floorEntry.floor.id)) { floorEntry.group.visible = false; }
      else if (!floorEntry.liftAway && !floorEntry.group.visible) { floorEntry.group.visible = true; }
      /* CSS2D etiketləri valideyn qrupun görünməzliyini bilmir — gizlənən mərtəbənin etiketlərini ayrıca gizlədirik */
      const labelsShown = floorEntry.group.visible && !floorEntry.liftAway;
      if (floorEntry.labelsShown !== labelsShown) {
        floorEntry.labelsShown = labelsShown;
        for (const entry of floorEntry.rooms) { if (entry.effects && entry.effects.labelElement) { entry.effects.labelElement.classList.toggle('floor-hidden', !labelsShown); } }
      }
    }
    /* Kəsik: kameraya baxan fasad tərəflərini gizlət (dollhouse) */
    this.cameraDirection.set(camera.position.x - controlsTarget.x, 0, camera.position.z - controlsTarget.z).normalize();
    const hideFacing = this.layout.viewMode !== 'exterior';
    for (const floorEntry of this.floors) {
      for (const side of floorEntry.facade.sides) {
        const visible = side.kind === 'roof' || !hideFacing || side.normal.dot(this.cameraDirection) < 0.2;
        if (side.group.visible !== visible) { side.group.visible = visible; this.shadowsDirty = true; }
      }
    }
    /* Seçim/hover konturları mərtəbə ilə hərəkət edir */
    for (const outline of [this.hoverOutline, this.selectOutline, this.selectFill]) {
      if (!outline.visible || !outline.userData.roomId) { continue; }
      const entry = this.roomEntries.get(outline.userData.roomId);
      if (!entry) { continue; }
      outline.position.set(entry.center.x, this.floors[entry.floorIndex].currentY + entry.floorY + (entry.wallHeight + 0.15) / 2, entry.center.z);
    }
    for (const fan of this.fanObjects) { fan.mesh.rotation.y += fan.speed * delta; }
    for (const material of Object.values(this.particleMaterials)) { material.uniforms.time.value = time; }
    const pulse = 0.5 + 0.5 * Math.sin(time * 4);
    for (const entry of this.roomEntries.values()) {
      if (!entry.effects || !entry.effects.shell.visible) { continue; }
      entry.effects.shellMaterial.uniforms.time.value = time;
      if (entry.effects.isMajor) {
        entry.effects.glowMaterial.opacity = 0.22 + 0.33 * pulse;
        if (entry.effects.outline) { entry.effects.outline.material.color.setRGB(1, 0.15 + 0.35 * pulse, 0.15 + 0.2 * pulse).multiplyScalar(1.5 + pulse * 2); }
      } else {
        const slowPulse = 0.5 + 0.5 * Math.sin(time * 1.4);
        entry.effects.glowMaterial.opacity = 0.08 + 0.07 * slowPulse;
        if (entry.effects.outline) { entry.effects.outline.material.color.set(TIER_COLORS.minor).multiplyScalar(0.8 + 0.3 * slowPulse); }
      }
    }
    /* Liftlər yalnız bitişik görünüşlərdə hərəkət edir */
    const { floorHeight } = this.dimensions();
    const showCabins = this.layout.viewMode !== 'floor';
    const topFloor = Math.max(this.floors.length - 2, 1);
    for (const cabin of this.liftCabins) {
      cabin.mesh.visible = showCabins;
      const cycle = (Math.sin(time * cabin.speed + cabin.phase) + 1) / 2;
      cabin.mesh.position.y = SLAB_THICKNESS + 1.25 + cycle * topFloor * floorHeight;
    }
  }

  /* ---------- Ətraf: model.site.objects — meydança, yol, ağaclar, fənərlər, avtomobillər (hər biri seçilir və redaktə olunur) ---------- */
  buildSite(dimensions) {
    disposeObject(this.siteGroup);
    this.siteEntries = new Map();
    this.sitePickMeshes = [];
    const { depth, floorHeight } = dimensions;
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1100, 72), new THREE.MeshStandardMaterial({ color: '#2c3a2a', roughness: 1 }));
    ground.userData.ownMaterial = true;
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.05;
    ground.receiveShadow = true;
    this.siteGroup.add(ground);
    this.groundMesh = ground;
    this.groundSurfaces = [ground];
    this.lawnSurfaces = [];
    this.rampMouths = [];
    /* Giriş qrupu: meydançadan 1-ci mərtəbəyə pilləkən, meydança (landing) və əlilliyi olan şəxslər üçün pandus */
    const entrance = this.entranceSettings();
    const stairWidth = entrance.width + 2;
    const landing = new THREE.Mesh(new THREE.BoxGeometry(stairWidth + 6, floorHeight, 3.2), materials.stone);
    landing.position.set(entrance.x, floorHeight / 2, depth / 2 + 1.5);
    landing.castShadow = true;
    landing.receiveShadow = true;
    this.siteGroup.add(landing);
    if (entrance.stairs) {
      const stepCount = Math.round(floorHeight / 0.17);
      const stepHeight = floorHeight / stepCount;
      const steps = new THREE.InstancedMesh(furnitureKinds.stairStep.geometry, materials.stone, stepCount);
      steps.userData.sharedResources = true;
      for (let stepIndex = 0; stepIndex < stepCount; stepIndex += 1) {
        temporaryObject.position.set(entrance.x, (stepHeight * (stepIndex + 1)) / 2, depth / 2 + 3 + (stepCount - 1 - stepIndex) * 0.32);
        temporaryObject.rotation.set(0, 0, 0);
        temporaryObject.scale.set(stairWidth, (stepHeight * (stepIndex + 1)) / 0.17, 1.1);
        temporaryObject.updateMatrix();
        steps.setMatrixAt(stepIndex, temporaryObject.matrix);
      }
      steps.castShadow = true;
      steps.receiveShadow = true;
      this.siteGroup.add(steps);
    }
    if (entrance.ramp) { this.buildAccessibleRamp(entrance, stairWidth, depth, floorHeight); }

    const collector = createCollector();
    /* Ağaclar və avtomobillər ayrıca toplanır: Parametrlər → Effektlər onları ayrıca gizlədə bilsin (bişirilmiş meshlər qarışmasın) */
    const treeCollector = createCollector();
    const carCollector = createCollector();
    this.lampOwners = [];
    this.streetPointLights = [];
    const objects = (this.model.site && this.model.site.objects) || [];
    let flagIndex = 0;
    for (const object of objects) {
      const scale = Number(object.scale) || 1;
      const rotation = Number(object.rotation) || 0;
      const x = Number(object.x) || 0;
      const z = Number(object.z) || 0;
      const props = object.props || {};
      switch (object.type) {
        case 'plaza': this.buildPlaza(object, props, scale); break;
        case 'road': this.buildRoad(object, props, scale); break;
        case 'sidewalk': case 'driveway': case 'lawn': this.buildSurface(object, props, scale); break;
        case 'tree': addInstance(treeCollector, 'treeTrunk', x, 0, z, rotation, scale, scale, scale); addInstance(treeCollector, 'treeCrown', x, 0, z, rotation, scale, scale, scale); break;
        case 'conifer': addInstance(treeCollector, 'treeTrunk', x, 0, z, rotation, scale, scale, scale); addInstance(treeCollector, 'treeCone', x, 0, z, rotation, scale, scale, scale); break;
        case 'shrub': addInstance(treeCollector, 'shrub', x, 0, z, rotation, scale, scale, scale, props.color ? new THREE.Color(props.color) : null); break;
        case 'streetLamp':
          addInstance(collector, 'lampPost', x, 0, z, rotation, scale, scale, scale);
          addInstance(collector, 'lampHead', x, 0, z, rotation, scale, scale, scale, new THREE.Color('#5b5f66'));
          this.lampOwners.push(object.id);
          {
            const lightColor = object.powerSource === 'city' ? '#b7ddff' : '#ffd08a';
            const pointLight = new THREE.PointLight(lightColor, 55, 22 * scale, 1.7);
            pointLight.position.set(x, 4.75 * scale, z);
            pointLight.castShadow = false;
            const pool = new THREE.Mesh(new THREE.CircleGeometry(7 * scale, 32), new THREE.MeshBasicMaterial({ color: lightColor, transparent: true, opacity: 0.24, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
            pool.userData.ownMaterial = true;
            pool.rotation.x = -Math.PI / 2;
            pool.position.set(x, 0.035, z);
            pool.renderOrder = 3;
            this.siteGroup.add(pointLight, pool);
            this.streetPointLights.push({ ownerId: object.id, light: pointLight, pool });
          }
          break;
        case 'car':
          addInstance(carCollector, 'carBody', x, 0.02, z, rotation, scale, scale, scale, new THREE.Color(props.color || '#d8dde3'));
          addInstance(carCollector, 'carWheels', x, 0.02, z, rotation, scale, scale, scale);
          break;
        case 'flagPole': {   /* soldan sağa: Azərbaycan, PARTNER, elyaro (enerji); props.flag ilə dəyişmək olar */
          const flagKind = FLAG_KINDS.includes(props.flag) ? props.flag : FLAG_KINDS[flagIndex % FLAG_KINDS.length];
          flagIndex += 1;
          addInstance(collector, 'flagPole', x, 0, z, rotation, scale, scale, scale);
          addInstance(collector, furnitureKinds[flagKind] ? flagKind : 'flagCloth', x, 0, z, rotation, scale, scale, scale);
          break;
        }
        case 'barrier': addInstance(collector, 'barrierBox', x, 0, z, rotation, scale, scale, scale); addInstance(collector, 'barrierArm', x, 0, z, rotation, scale, scale, scale, new THREE.Color('#e8463a')); break;
        case 'fence': this.addFenceInstances(collector, object, props, scale); break;
        case 'parkingSpot': {
          const cos = Math.cos(rotation); const sin = Math.sin(rotation);
          for (const u of [-1.25, 1.25]) { addInstance(collector, 'parkingLine', x + u * cos, 0.02, z - u * sin, rotation + Math.PI / 2, 5 * scale, 1, 1); }
          break;
        }
        case 'parkingRamp': this.buildParkingRamp(object, props, dimensions); break;
        case 'siteDevice': {
          const item = this.catalogIndex && this.catalogIndex.get(object.catalogId);
          const kindName = item && furnitureKinds[item.mesh] ? item.mesh : 'genericDevice';
          addInstance(collector, kindName, x, 0, z, rotation, scale, scale, scale, furnitureKinds[kindName].colored ? new THREE.Color('#5b5f66') : null);
          break;
        }
        default:
          if (furnitureKinds[object.type]) { addInstance(collector, object.type, x, 0, z, rotation, scale, scale, scale, props.color ? new THREE.Color(props.color) : null); }
          else { this.buildGenericSiteObject(object); }
      }
      this.addSitePick(object);
    }
    /* PERF-7: hər küçə lampası ayrıca PointLight idi (17 işıq). Hər işıq hər pikselin şeyderində hesablanır: 1366×768-də
       render 10,0 → 4,5 ms (kadrın ~40 %-i). İndi yalnız binaya ən yaxın MAX_STREET_LIGHTS lampa real işıq verir, qalanlarında
       yerdəki işıq hovuzu (pool) və parlayan başlıq qalır. İşıq sayı sabitdir: gecə/gündüz keçidində şeyder kompilyasiyası olmur. */
    const MAX_STREET_LIGHTS = 4;
    const byDistance = this.streetPointLights.slice().sort((a, b) => (a.light.position.x ** 2 + a.light.position.z ** 2) - (b.light.position.x ** 2 + b.light.position.z ** 2));
    for (const effect of byDistance.slice(MAX_STREET_LIGHTS)) { this.siteGroup.remove(effect.light); effect.light.dispose(); effect.light = null; }
    /* Fasad işıqları: binanın ətrafında yerdə, fasada yönəlmiş LED projektorlar (gecə yanır) */
    const facadeSettings = this.model.building.facadeLights;
    if (facadeSettings && facadeSettings.enabled !== false) {
      const count = facadeLightCount(this.model.building);
      const { width } = dimensions;
      const perimeter = 2 * (width + depth);
      collector.currentLightGroup = 'facade';
      for (let index = 0; index < count; index += 1) {
        let along = (index + 0.5) * perimeter / count;
        let x; let z; let rotation;
        if (along < width) { x = -width / 2 + along; z = depth / 2 + 0.9; rotation = Math.PI; }
        else if ((along -= width) < depth) { x = width / 2 + 0.9; z = depth / 2 - along; rotation = Math.PI / 2; }
        else if ((along -= depth) < width) { x = width / 2 - along; z = -depth / 2 - 0.9; rotation = 0; }
        else { along -= width; x = -width / 2 - 0.9; z = -depth / 2 + along; rotation = -Math.PI / 2; }
        addInstance(collector, 'floodLight', x, 0.25, z, rotation, 1, 1, 1, new THREE.Color('#2a2d33'));
      }
      collector.currentLightGroup = null;
    }
    const childCountBefore = this.siteGroup.children.length;
    const siteMeshes = buildInstancedMeshes(collector, this.siteGroup, true);
    this.facadeLightMesh = siteMeshes.floodLight || null;
    this.siteDecor = this.siteGroup.children.slice(childCountBefore);
    this.lampHeads = siteMeshes.lampHead || null;
    this.siteKindMeshes = siteMeshes;
    this.siteLayerGroups = { trees: new THREE.Group(), cars: new THREE.Group() };
    buildInstancedMeshes(treeCollector, this.siteLayerGroups.trees, true);
    buildInstancedMeshes(carCollector, this.siteLayerGroups.cars, true);
    this.siteGroup.add(this.siteLayerGroups.trees, this.siteLayerGroups.cars);
    this.buildSiteConnections(dimensions);
    this.setNight(this.isNight);
    this.applySiteLayers();
  }

  /* Parametrlər → Effektlər: ağaclar, çəmən, avtomobillər. Ərazi yenidən qurulanda seçim qorunur. */
  setSiteLayerVisible(layer, visible) {
    this.siteLayerVisibility = { ...(this.siteLayerVisibility || {}), [layer]: visible };
    this.applySiteLayers();
  }
  applySiteLayers() {
    const visibility = this.siteLayerVisibility || {};
    const section = this.appliedGroundMode === 'section';
    for (const [layer, group] of Object.entries(this.siteLayerGroups || {})) { group.visible = visibility[layer] !== false && !section; }
    const grass = visibility.grass !== false;
    for (const lawn of this.lawnSurfaces || []) { lawn.visible = grass && !section; }
    if (this.groundMesh) { this.groundMesh.material.color.set(grass ? '#2c3a2a' : '#4a4f52'); }
    this.shadowsDirty = true;
  }

  /* Həyət elektrik skeleti. Narıncı xətlər bina sayğacına, mavi xətlər isə
     ayrıca dövlət/şəhər sayğacına gedir və binanın enerji cəminə qarışmır. */
  buildSiteConnections(dimensions) {
    const powered = (this.model.site.objects || []).filter((object) => siteTypeInfo(object.type).powered || object.catalogId);
    if (!powered.length) { return; }
    const buildingSource = new THREE.Vector3(-dimensions.width / 2 + 2, 0.22, -dimensions.depth / 2 + 2);
    const citySource = new THREE.Vector3(dimensions.width / 2 + 24, 0.22, dimensions.depth / 2 + 20);
    const positions = []; const colors = [];
    for (const object of powered) {
      const from = new THREE.Vector3(Number(object.x) || 0, 0.22, Number(object.z) || 0);
      const city = object.powerSource === 'city';
      const to = city ? citySource : buildingSource;
      const elbow = new THREE.Vector3(from.x, 0.22, to.z);
      const color = new THREE.Color(city ? '#43b7ff' : '#ff9f2f');
      for (const [a, b] of [[from, elbow], [elbow, to]]) {
        positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.9 }));
    lines.userData.ownMaterial = true;
    lines.renderOrder = 12;
    lines.visible = Boolean(this.connectionsVisible);
    this.siteGroup.add(lines);
    this.connectionLines.push(lines);
    const addMeter = (position, color, labelText) => {
      const meter = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.5, 0.7), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.25 }));
      meter.userData.ownMaterial = true;
      meter.position.set(position.x, 0.75, position.z);
      this.siteGroup.add(meter);
      const element = document.createElement('div');
      element.className = 'room-tag show'; element.textContent = labelText;
      const label = new CSS2DObject(element); label.position.set(0, 1.2, 0); meter.add(label);
    };
    addMeter(buildingSource, '#ff9f2f', 'Bina sayğacı');
    addMeter(citySource, '#43b7ff', 'Dövlət sayğacı');
  }

  /* Hasar: dirəklər hər 2,5 m-dən, aralarında panel (uzunluq props.width) */
  addFenceInstances(collector, object, props, scale) {
    const length = (Number(props.width) || 10) * scale;
    const count = Math.max(1, Math.round(length / 2.5));
    const step = length / count;
    const rotation = Number(object.rotation) || 0;
    const cos = Math.cos(rotation); const sin = Math.sin(rotation);
    for (let index = 0; index <= count; index += 1) {
      const u = -length / 2 + index * step;
      addInstance(collector, 'fencePost', object.x + u * cos, 0, object.z - u * sin, rotation);
      if (index < count) { addInstance(collector, 'fencePanel', object.x + (u + step / 2) * cos, 0, object.z - (u + step / 2) * sin, rotation, step, 1, 1); }
    }
  }
  /* Əlilliyi olan şəxslər üçün pandus: 1:12 meyl, hər qolda 1 m qalxma, qollar arasında meydançalar (zigzaq) */
  buildAccessibleRamp(entrance, stairWidth, depth, floorHeight) {
    const runLength = 12;
    const runWidth = 1.6;
    const runCount = Math.max(1, Math.ceil(floorHeight / 1));
    const rise = floorHeight / runCount;
    const startX = entrance.x + stairWidth / 2 + 4.5;
    const parts = [];
    const rails = [];
    for (let runIndex = 0; runIndex < runCount; runIndex += 1) {
      const z = depth / 2 + 3.4 + (runCount - 1 - runIndex) * (runWidth + 0.25);
      const bottom = runIndex * rise;
      const direction = runIndex % 2 === 0 ? 1 : -1;
      const geometry = new THREE.BoxGeometry(runLength, 0.25, runWidth);
      geometry.rotateZ(direction * Math.atan2(rise, runLength));
      geometry.translate(startX + runLength / 2, bottom + rise / 2, z);
      parts.push(geometry);
      rails.push([startX + runLength / 2, bottom + rise / 2, z + runWidth / 2, direction]);
      /* Qolun sonunda dönmə meydançası */
      const landingX = direction > 0 ? startX + runLength + 0.9 : startX - 0.9;
      parts.push(boxPart(1.8, bottom + rise, runWidth * 2 + 0.25, landingX, (bottom + rise) / 2, z - (runWidth + 0.25) / 2));
    }
    const ramp = new THREE.Mesh(merge(parts), materials.stone);
    ramp.castShadow = true;
    ramp.receiveShadow = true;
    this.siteGroup.add(ramp);
    const railGeometry = [];
    for (const [x, y, z, direction] of rails) {
      const geometry = new THREE.BoxGeometry(runLength, 0.05, 0.05);
      geometry.rotateZ(direction * Math.atan2(rise, runLength));
      geometry.translate(x, y + 0.95, z);
      railGeometry.push(geometry);
    }
    const railMesh = new THREE.Mesh(merge(railGeometry), materials.mullion);
    this.siteGroup.add(railMesh);
  }
  /* Yeraltı parkinqə maşın rampası: torpaq səviyyəsindən −1 mərtəbəyə enir, yanlarda dayaq divarları */
  buildParkingRamp(object, props, dimensions) {
    const length = Number(props.width) || 24;
    const rampWidth = Number(props.depth) || 7;
    const drop = dimensions.floorHeight;
    const group = new THREE.Group();
    group.position.set(Number(object.x) || 0, 0, Number(object.z) || 0);
    group.rotation.y = Number(object.rotation) || 0;
    const slope = new THREE.BoxGeometry(length, 0.3, rampWidth);
    slope.rotateZ(-Math.atan2(drop, length));
    slope.translate(0, -drop / 2, 0);
    const surface = new THREE.Mesh(slope, new THREE.MeshStandardMaterial({ color: '#3a3e44', roughness: 0.9 }));
    surface.userData.ownMaterial = true;
    surface.receiveShadow = true;
    group.add(surface);
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(length, drop + 1.0, 0.3), materials.concrete);
      wall.position.set(0, (1.0 - drop) / 2, side * (rampWidth / 2 + 0.15));
      wall.castShadow = true;
      group.add(wall);
    }
    /* Yuxarıdan baxanda rampanın ağzı tünd görünür (torpaq onu örtməsin) */
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(length, rampWidth), new THREE.MeshBasicMaterial({ color: '#15181c' }));
    mouth.userData.ownMaterial = true;
    mouth.rotation.x = -Math.PI / 2;
    mouth.position.y = 0.03;
    mouth.userData.groundOverlay = true;
    group.add(mouth);
    this.rampMouths = this.rampMouths || [];
    this.rampMouths.push(mouth);
    this.siteGroup.add(group);
  }
  /* Yeraltı mərtəbələrin kəsik görünüşü üçün torpaq qutusu (arxa, yan divarlar və dib) */
  buildUndergroundSection(dimensions) {
    this.sectionGroup = new THREE.Group();
    this.sectionGroup.visible = false;
    this.siteGroup.add(this.sectionGroup);
    if (!this.undergroundCount) { return; }
    const { width, depth, floorHeight } = dimensions;
    const bottom = -this.undergroundCount * floorHeight - 0.4;
    const soil = new THREE.MeshStandardMaterial({ color: '#7a5a3c', roughness: 1, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    const margin = 1.2;
    const height = -bottom;
    const pieces = [
      [width + margin * 2, height, 0.4, 0, bottom / 2, -depth / 2 - margin],
      [0.4, height, depth + margin * 2, -width / 2 - margin, bottom / 2, 0],
      [0.4, height, depth + margin * 2, width / 2 + margin, bottom / 2, 0],
      [width + margin * 2, 0.4, depth + margin * 2, 0, bottom, 0]
    ];
    pieces.forEach(([sizeX, sizeY, sizeZ, x, y, z], index) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(sizeX, sizeY, sizeZ), soil);
      mesh.position.set(x, y, z);
      mesh.userData.ownMaterial = index === 0;
      this.sectionGroup.add(mesh);
    });
  }
  /* Torpaq rejimi: 'solid' — tam, 'transparent' — yarışəffaf, 'section' — kəsik (torpaq gizlənir, yeraltı qutu görünür) */
  setGroundMode(mode) { this.groundMode = mode; this.applyGroundMode(); }
  effectiveGroundMode() {
    const selected = this.floors[this.layout.selectedFloorIndex];
    if (this.layout.viewMode === 'floor' && selected && selected.floor.underground) { return 'section'; }
    return this.groundMode || 'solid';
  }
  applyGroundMode() {
    const mode = this.effectiveGroundMode();
    this.appliedGroundMode = mode;
    for (const mesh of this.groundSurfaces || []) {
      const material = mesh.material;
      if (!material || !material.isMaterial) { continue; }
      material.transparent = mode !== 'solid';
      material.opacity = mode === 'transparent' ? 0.32 : 1;
      material.depthWrite = mode === 'solid';
      material.needsUpdate = true;
      mesh.visible = mode !== 'section';
    }
    for (const mouth of this.rampMouths || []) { mouth.visible = mode === 'solid'; }
    if (this.sectionGroup) { this.sectionGroup.visible = mode === 'section'; }
    if (this.siteDecor) { for (const mesh of this.siteDecor) { mesh.visible = mode !== 'section'; } }
    this.applySiteLayers();
    this.shadowsDirty = true;
  }

  /* Seçim qutusu: obyektin növünə görə ölçü (meydança və yol üçün props-dan) */
  siteObjectSize(object) {
    const info = siteTypeInfo(object.type);
    const scale = Number(object.scale) || 1;
    const props = object.props || {};
    if (info.resizable) { return [(Number(props.width) || info.size[0]) * scale, info.size[1], (Number(props.depth) || info.size[2]) * scale]; }
    return info.size.map((value) => value * scale);
  }
  addSitePick(object) {
    const size = this.siteObjectSize(object);
    const pick = makePickMesh(Math.max(size[0], 0.3), Math.max(size[1], 0.3), Math.max(size[2], 0.3));
    pick.position.set(Number(object.x) || 0, Math.max(size[1], 0.3) / 2, Number(object.z) || 0);
    pick.rotation.y = Number(object.rotation) || 0;
    pick.userData = { siteObjectId: object.id, surface: Boolean(siteTypeInfo(object.type).resizable) };
    this.siteGroup.add(pick);
    this.sitePickMeshes.push(pick);
    this.siteEntries.set(object.id, { object, pickMesh: pick, size });
  }
  buildPlaza(object, props, scale) {
    const plazaWidth = (Number(props.width) || 90) * scale;
    const plazaDepth = (Number(props.depth) || 70) * scale;
    const group = new THREE.Group();
    group.position.set(Number(object.x) || 0, 0, Number(object.z) || 0);
    group.rotation.y = Number(object.rotation) || 0;
    const plaza = new THREE.Mesh(new THREE.BoxGeometry(plazaWidth, 0.2, plazaDepth), new THREE.MeshStandardMaterial({ color: '#8d8f92', roughness: 0.85 }));
    plaza.userData.ownMaterial = true;
    plaza.receiveShadow = true;
    group.add(plaza);
    this.groundSurfaces.push(plaza);
    const linePositions = [];
    for (let lineX = -plazaWidth / 2; lineX <= plazaWidth / 2; lineX += 2) { linePositions.push(lineX, 0.11, -plazaDepth / 2, lineX, 0.11, plazaDepth / 2); }
    for (let lineZ = -plazaDepth / 2; lineZ <= plazaDepth / 2; lineZ += 2) { linePositions.push(-plazaWidth / 2, 0.11, lineZ, plazaWidth / 2, 0.11, lineZ); }
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
    this.plazaLines = new THREE.LineSegments(lineGeometry, new THREE.LineBasicMaterial({ color: '#7b7d80', transparent: true, opacity: 0.6 }));
    this.plazaLines.userData.ownMaterial = true;
    group.add(this.plazaLines);
    this.groundSurfaces.push(this.plazaLines);
    this.siteGroup.add(group);
  }
  buildRoad(object, props, scale) {
    const length = (Number(props.width) || 600) * scale;
    const roadWidth = (Number(props.depth) || 14) * scale;
    const group = new THREE.Group();
    group.position.set(Number(object.x) || 0, 0, Number(object.z) || 0);
    group.rotation.y = Number(object.rotation) || 0;
    const road = new THREE.Mesh(new THREE.BoxGeometry(length, 0.1, roadWidth), new THREE.MeshStandardMaterial({ color: '#25282d', roughness: 0.92 }));
    road.userData.ownMaterial = true;
    road.receiveShadow = true;
    group.add(road);
    this.groundSurfaces.push(road);
    const curb = new THREE.Mesh(new THREE.BoxGeometry(length, 0.18, 0.4), materials.stone);
    curb.position.set(0, 0.06, -roadWidth / 2 - 0.2);
    group.add(curb);
    const dashPositions = [];
    for (let dashX = -length / 2; dashX < length / 2; dashX += 7) { dashPositions.push(dashX, 0.07, 0, Math.min(dashX + 3.5, length / 2), 0.07, 0); }
    const dashGeometry = new THREE.BufferGeometry();
    dashGeometry.setAttribute('position', new THREE.Float32BufferAttribute(dashPositions, 3));
    const dashes = new THREE.LineSegments(dashGeometry, new THREE.LineBasicMaterial({ color: '#c9c9c0' }));
    dashes.userData.ownMaterial = true;
    group.add(dashes);
    this.siteGroup.add(group);
  }
  /* Səki, maşın girişi, çəmən — rəngli düz plitə */
  buildSurface(object, props, scale) {
    const colors = { sidewalk: '#a7a9ac', driveway: '#3a3e44', lawn: '#4f8a3a' };
    const heights = { sidewalk: 0.15, driveway: 0.1, lawn: 0.08 };
    const width = (Number(props.width) || 10) * scale;
    const depthValue = (Number(props.depth) || 4) * scale;
    const height = heights[object.type] || 0.1;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depthValue), new THREE.MeshStandardMaterial({ color: props.color || colors[object.type] || '#888888', roughness: 0.9 }));
    mesh.userData.ownMaterial = true;
    mesh.position.set(Number(object.x) || 0, height / 2, Number(object.z) || 0);
    mesh.rotation.y = Number(object.rotation) || 0;
    mesh.receiveShadow = true;
    this.siteGroup.add(mesh);
    this.groundSurfaces.push(mesh);
    if (object.type === 'lawn') { this.lawnSurfaces.push(mesh); }
  }
  /* 3D modeli hələ olmayan növ: sadə qutu (seçilir, köçürülür) */
  buildGenericSiteObject(object) {
    const size = this.siteObjectSize(object);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), new THREE.MeshStandardMaterial({ color: (object.props && object.props.color) || '#9aa3ad', roughness: 0.7 }));
    mesh.userData.ownMaterial = true;
    mesh.position.set(Number(object.x) || 0, size[1] / 2, Number(object.z) || 0);
    mesh.rotation.y = Number(object.rotation) || 0;
    mesh.castShadow = true;
    this.siteGroup.add(mesh);
  }
}
