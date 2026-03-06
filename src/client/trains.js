import * as THREE from "three";
import { latLngToWorld } from "./projection.js";

const TRAIN_Y = 1.5;
const PULSE_SPEED = 3.0;

export class TrainRenderer {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = "trains";
    scene.add(this.group);

    // Map serviceId → { mesh, targetPos, currentPos, data }
    this.trainMeshes = new Map();

    // Raycasting
    this.raycaster = new THREE.Raycaster();
    this.raycaster.params.Points = { threshold: 3 };
  }

  /** Update train positions from live data. Smoothly interpolates. */
  update(liveTrains, operatorFilter, dt) {
    const activeIds = new Set();

    for (const train of liveTrains) {
      // Apply operator filter
      if (operatorFilter && !operatorFilter.has(train.operator)) continue;

      activeIds.add(train.serviceId);
      const { x, z } = latLngToWorld(train.lat, train.lng);
      const targetPos = new THREE.Vector3(x, TRAIN_Y, z);

      let entry = this.trainMeshes.get(train.serviceId);
      if (!entry) {
        // Create new train dot
        const geo = new THREE.CircleGeometry(1.5, 12);
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(train.operatorColor),
          transparent: true,
          opacity: 0.95,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.copy(targetPos);
        mesh.userData = {
          serviceId: train.serviceId,
          isTrain: true,
        };
        this.group.add(mesh);

        // Glow ring
        const glowGeo = new THREE.RingGeometry(2.0, 3.5, 16);
        const glowMat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(train.operatorColor),
          transparent: true,
          opacity: 0.2,
          side: THREE.DoubleSide,
        });
        const glow = new THREE.Mesh(glowGeo, glowMat);
        glow.rotation.x = -Math.PI / 2;
        glow.position.copy(targetPos);
        this.group.add(glow);

        entry = {
          mesh,
          glow,
          targetPos: targetPos.clone(),
          currentPos: targetPos.clone(),
          data: train,
          time: 0,
        };
        this.trainMeshes.set(train.serviceId, entry);
      } else {
        entry.targetPos.copy(targetPos);
        entry.data = train;
      }
    }

    // Remove trains no longer active
    for (const [id, entry] of this.trainMeshes) {
      if (!activeIds.has(id)) {
        this.group.remove(entry.mesh);
        this.group.remove(entry.glow);
        entry.mesh.geometry.dispose();
        entry.mesh.material.dispose();
        entry.glow.geometry.dispose();
        entry.glow.material.dispose();
        this.trainMeshes.delete(id);
      }
    }

    // Animate positions
    for (const entry of this.trainMeshes.values()) {
      // Lerp toward target
      entry.currentPos.lerp(entry.targetPos, Math.min(1, dt * 3));
      entry.mesh.position.copy(entry.currentPos);
      entry.glow.position.set(entry.currentPos.x, entry.currentPos.y - 0.1, entry.currentPos.z);

      // Pulse effect for delayed trains
      entry.time += dt;
      if (entry.data.delayMins > 0) {
        const pulse = 0.15 + 0.15 * Math.sin(entry.time * PULSE_SPEED);
        entry.glow.material.opacity = pulse;
        entry.glow.scale.setScalar(1.0 + 0.3 * Math.sin(entry.time * PULSE_SPEED));
      } else {
        entry.glow.material.opacity = 0.15;
      }
    }
  }

  /** Raycast against train meshes. Returns data of closest hit or null. */
  raycast(mouse, camera) {
    this.raycaster.setFromCamera(mouse, camera);
    const meshes = Array.from(this.trainMeshes.values()).map(e => e.mesh);
    const hits = this.raycaster.intersectObjects(meshes);
    if (hits.length > 0) {
      const serviceId = hits[0].object.userData.serviceId;
      const entry = this.trainMeshes.get(serviceId);
      return entry?.data ?? null;
    }
    return null;
  }

  getTrainCount() {
    return this.trainMeshes.size;
  }
}
