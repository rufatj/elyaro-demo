/* İnsanlar (Mərhələ 4): datadakı insan sayına görə 3D fiqurlar. Bir InstancedMesh (aşağı poli fiqur), yeriş animasiyası
   vertex shader-də (ayaq və qol yellənməsi, hər fiqurun öz fazası). Miqyas avtomatik: 1 fiqur = N nəfər (ekranda yazılır).
   Paylanma: otaqların tutumuna (capacity, yoxdursa insan sayı/sahə) görə; dəhliz, lobbi və parkinqə kiçik paylar.
   Data varsa data üstündür — redaktordakı tutum yalnız paylanma çəkisidir. */
import * as THREE from 'three';
import { boxPart, merge } from './assets.js';

import { MAX_FIGURES, chooseScale, figureCount, distributionWeights, allocateFigures } from './people-plan.js';
export { MAX_FIGURES, chooseScale, figureCount };

const SHIRT_COLORS = ['#1f6fe0', '#d6324a', '#1d9a55', '#f08c00', '#7b3fe4', '#0aa3b5', '#e8559b', '#2b3a4a', '#c99a00', '#e0602a'];

function figureGeometry() {
  /* Ayaqlar (y < 0,85) və qollar (|x| > 0,2) shader-də yellənir; baş və gövdə sabit */
  const parts = [
    boxPart(0.13, 0.82, 0.16, -0.09, 0.41, 0), boxPart(0.13, 0.82, 0.16, 0.09, 0.41, 0),
    boxPart(0.42, 0.62, 0.24, 0, 1.15, 0),
    boxPart(0.1, 0.6, 0.12, -0.27, 1.12, 0), boxPart(0.1, 0.6, 0.12, 0.27, 1.12, 0),
    new THREE.SphereGeometry(0.13, 10, 8).translate(0, 1.62, 0)
  ];
  return merge(parts.map((geometry) => (geometry.index ? geometry.toNonIndexed() : geometry)));
}

export class PeopleLayer {
  constructor(scene) {
    this.scene = scene;
    this.geometry = figureGeometry();
    this.phases = new Float32Array(MAX_FIGURES);
    this.walking = new Float32Array(MAX_FIGURES);
    this.geometry.setAttribute('instancePhase', new THREE.InstancedBufferAttribute(this.phases, 1));
    this.geometry.setAttribute('instanceWalking', new THREE.InstancedBufferAttribute(this.walking, 1));
    this.uniforms = { time: { value: 0 } };
    const material = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.75 });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.time = this.uniforms.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float instancePhase;\nattribute float instanceWalking;\nuniform float time;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float swing = sin(time * 7.0 + instancePhase) * instanceWalking;
          if (position.y < 0.85) { transformed.z += swing * (0.85 - position.y) * 0.55 * sign(position.x); }
          else if (abs(position.x) > 0.2 && position.y < 1.45) { transformed.z -= swing * (1.42 - position.y) * 0.45 * sign(position.x); }`);
    };
    this.mesh = new THREE.InstancedMesh(this.geometry, material, MAX_FIGURES);
    this.mesh.count = 0;
    this.mesh.castShadow = false;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let index = 0; index < MAX_FIGURES; index += 1) {
      this.mesh.setColorAt(index, new THREE.Color(SHIRT_COLORS[index % SHIRT_COLORS.length]));
      this.phases[index] = (index * 2.399) % (Math.PI * 2);
    }
    scene.add(this.mesh);
    this.agents = [];
    this.temporary = new THREE.Object3D();
    this.visible = true;
    this.seed = 7;
    this.info = { people: 0, scale: 1, figures: 0 };
  }

  random() { this.seed = (this.seed * 16807) % 2147483647; return (this.seed - 1) / 2147483646; }

  /* Otağın daxilində təsadüfi nöqtə (divarlardan 0,6 m aralı) */
  pointInRoom(entry) {
    const rectangle = entry.rectangle;
    const margin = Math.min(0.6, rectangle.width / 4, rectangle.depth / 4);
    return { x: rectangle.centerX - rectangle.width / 2 + margin + this.random() * Math.max(rectangle.width - margin * 2, 0.1), z: rectangle.centerZ - rectangle.depth / 2 + margin + this.random() * Math.max(rectangle.depth - margin * 2, 0.1) };
  }

  /* people — həmin saatdakı insan sayı; peak — ilin piki (miqyas üçün); hour — saat (iş saatı yoxlaması) */
  setOccupancy(building, model, people, peak, hour) {
    this.building = building;
    const scale = chooseScale(Math.max(peak || people, 1));
    const count = Math.min(MAX_FIGURES, figureCount(people, scale));
    this.info = { people: Math.round(people), scale, figures: count };
    const targets = distributionWeights(model, hour);
    const allocation = allocateFigures(targets, count);
    const wanted = [];
    targets.forEach((target, index) => { for (let copy = 0; copy < allocation[index]; copy += 1) { wanted.push(target.room.id); } });
    /* Mövcud agentləri saxlayırıq (otağı eynidirsə) — say dəyişəndə fiqurlar "atlamır" */
    const keep = [];
    const pool = [...this.agents];
    for (const roomId of wanted) {
      const existingIndex = pool.findIndex((agent) => agent.roomId === roomId);
      if (existingIndex >= 0) { keep.push(pool.splice(existingIndex, 1)[0]); continue; }
      const entry = building.roomEntries.get(roomId);
      if (!entry) { continue; }
      const start = this.pointInRoom(entry);
      const sitting = entry.room.typeId === 'open-office' || entry.room.typeId === 'cabinet' || entry.room.typeId === 'meeting';
      keep.push({ roomId, x: start.x, z: start.z, target: this.pointInRoom(entry), pause: this.random() * 4, speed: 0.9 + this.random() * 0.6, mobility: sitting ? 0.35 : 0.9, heading: this.random() * Math.PI * 2 });
    }
    this.agents = keep;
  }

  setVisible(visible) { this.visible = visible; this.mesh.visible = visible; }

  update(time, delta) {
    this.uniforms.time.value = time;
    if (!this.visible || !this.building) { this.mesh.count = 0; return; }
    let drawn = 0;
    const building = this.building;
    for (let index = 0; index < this.agents.length && drawn < MAX_FIGURES; index += 1) {
      const agent = this.agents[index];
      const entry = building.roomEntries.get(agent.roomId);
      if (!entry) { continue; }
      const floorEntry = building.floors[entry.floorIndex];
      if (!floorEntry || !floorEntry.group.visible || floorEntry.liftAway) { continue; }
      let walking = 0;
      if (agent.pause > 0) {
        agent.pause -= delta;
      } else {
        const dx = agent.target.x - agent.x;
        const dz = agent.target.z - agent.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 0.15) {
          agent.pause = this.random() < agent.mobility ? 1 + this.random() * 4 : 6 + this.random() * 20;
          agent.target = this.pointInRoom(entry);
        } else {
          const step = Math.min(distance, agent.speed * delta);
          agent.x += dx / distance * step;
          agent.z += dz / distance * step;
          agent.heading = Math.atan2(dx, dz);
          walking = 1;
        }
      }
      this.walking[drawn] = walking;
      this.phases[drawn] = (index * 2.399) % (Math.PI * 2);
      this.temporary.position.set(agent.x, floorEntry.currentY + entry.floorY + 0.04, agent.z);
      this.temporary.rotation.set(0, agent.heading, 0);
      /* Proyektorda görünsün deyə fiqurlar real ölçünün 1,3 qatıdır */
      this.temporary.scale.setScalar(1.3);
      this.temporary.updateMatrix();
      this.mesh.setMatrixAt(drawn, this.temporary.matrix);
      drawn += 1;
    }
    this.mesh.count = drawn;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.geometry.attributes.instanceWalking.needsUpdate = true;
    this.geometry.attributes.instancePhase.needsUpdate = true;
  }
}
