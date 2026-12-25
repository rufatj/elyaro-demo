/* Ölçü xətləri: seçilmiş obyektdən divarlara qədər müvəqqəti ölçülər, obyektin öz ölçüləri və saxlanılan ölçmələr (metr). */
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { formatMeters } from './snapping.js';

export class DimensionLayer {
  constructor(scene, className = 'dimension-tag') {
    this.group = new THREE.Group();
    this.group.renderOrder = 20;
    scene.add(this.group);
    this.className = className;
    this.material = new THREE.LineBasicMaterial({ color: '#0a5bd3', depthTest: false, transparent: true });
    this.labels = [];
  }

  setColor(color) { this.material.color.set(color); }

  clear() {
    for (const label of this.labels) { label.element.remove(); }
    this.labels = [];
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      if (child.geometry) { child.geometry.dispose(); }
    }
  }

  /* items: [{ from:{x,y,z}, to:{x,y,z}, text?, id?, emphasis? }] */
  show(items) {
    this.clear();
    const positions = [];
    for (const item of items) {
      const from = new THREE.Vector3(item.from.x, item.from.y ?? 0, item.from.z);
      const to = new THREE.Vector3(item.to.x, item.to.y ?? 0, item.to.z);
      const length = from.distanceTo(to);
      if (length < 0.05) { continue; }
      positions.push(from.x, from.y, from.z, to.x, to.y, to.z);
      /* Uclarda kiçik perpendikulyar işarələr */
      const direction = to.clone().sub(from).normalize();
      const side = new THREE.Vector3(-direction.z, 0, direction.x).multiplyScalar(0.25);
      if (side.lengthSq() < 1e-6) { side.set(0.25, 0, 0); }
      for (const end of [from, to]) { positions.push(end.x - side.x, end.y, end.z - side.z, end.x + side.x, end.y, end.z + side.z); }
      const element = document.createElement('div');
      element.className = this.className + (item.emphasis ? ' emphasis' : '');
      element.textContent = item.text || formatMeters(length);
      if (item.id) { element.dataset.dimensionId = item.id; }
      const label = new CSS2DObject(element);
      label.position.copy(from).add(to).multiplyScalar(0.5);
      this.group.add(label);
      this.labels.push(label);
    }
    if (positions.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const lines = new THREE.LineSegments(geometry, this.material);
      lines.renderOrder = 20;
      this.group.add(lines);
    }
  }
}
