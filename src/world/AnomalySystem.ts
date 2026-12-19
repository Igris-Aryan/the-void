import * as THREE from 'three';
import type { EventSystem, GameEvents } from '../core/EventSystem';
import type { Interactable, PlayerInteraction } from '../player/PlayerInteraction';
import type { AnomalySpec } from './UniverseGenerator';

export interface AnomalyHooks {
  isDiscovered: (id: string) => boolean;
  onAttune: (spec: AnomalySpec) => void;
}

interface RuntimeMaterials {
  mat: THREE.Material & { opacity: number; transparent: boolean };
  base: number;
}

interface AnomalyRuntime {
  spec: AnomalySpec;
  group: THREE.Group;
  rings: THREE.Object3D[];
  inner: THREE.Object3D | null;
  outer: THREE.Object3D | null;
  hit: THREE.Mesh;
  mats: RuntimeMaterials[];
  attuned: boolean;
  visibleFactor: number;
  rootOpacity: number;
  baseY: number;
}

const REVEAL_IN = 9.5;
const REVEAL_OUT = 13;

/**
 * Hidden and visible anomalies plus the unique landmark relic of each
 * dimension. Hidden anomalies only manifest when the player gets close.
 */
export class AnomalySystem {
  readonly group = new THREE.Group();
  private runtimes: AnomalyRuntime[] = [];
  private hooks: AnomalyHooks | null = null;
  private defAccent = 0xff4058;
  private defSecondary = 0xdfe7ff;
  private defId = 0;

  sensorActive = false;
  sensorDistance = 0;
  sensorAngle = 0;
  sensorLabel = '';

  constructor(
    private readonly interaction: PlayerInteraction,
    private readonly events: EventSystem<GameEvents>,
  ) {
    this.group.name = 'anomaly-system';
  }

  build(root: THREE.Object3D, dim: number, accent: number, secondary: number, specs: AnomalySpec[], landmark: AnomalySpec | null, hooks: AnomalyHooks): void {
    this.clear();
    this.hooks = hooks;
    this.defAccent = accent;
    this.defSecondary = secondary;
    this.defId = dim;
    root.add(this.group);
    for (const spec of specs) {
      this.runtimes.push(this.createAnomaly(spec, false));
    }
    if (landmark) {
      this.runtimes.push(this.createLandmark(landmark));
    }
  }

  private glowColor(hex: number, lift = 0.2, mult = 2.2): THREE.Color {
    return new THREE.Color(hex).lerp(new THREE.Color(0xffffff), lift).multiplyScalar(mult);
  }

  private registerMaterial(runtime: AnomalyRuntime, mat: THREE.Material & { opacity: number; transparent: boolean }, base: number): void {
    mat.transparent = true;
    mat.opacity = base;
    runtime.mats.push({ mat, base });
  }

  private makeHit(runtime: AnomalyRuntime, radius: number): void {
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
    const hit = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), hitMat);
    hit.name = `hit:${runtime.spec.id}`;
    runtime.group.add(hit);
    runtime.hit = hit;
    runtime.mats.push({ mat: hitMat as THREE.Material & { opacity: number; transparent: boolean }, base: 0 });
  }

  private createAnomaly(spec: AnomalySpec, _landmark: boolean): AnomalyRuntime {
    const accent = this.glowColor(this.defAccent, 0.25, 2.3);
    const secondary = this.glowColor(this.defSecondary, 0.05, 1.6);
    const group = new THREE.Group();
    group.position.copy(spec.position);
    group.name = spec.id;
    group.visible = !spec.hidden;

    const wireMat = new THREE.LineBasicMaterial({ color: secondary, transparent: true, opacity: 0.8, depthWrite: false });
    const coreMat = new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.95, depthWrite: false });
    const ringMat = new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.7, depthWrite: false });
    const ringMat2 = new THREE.MeshBasicMaterial({ color: secondary, transparent: true, opacity: 0.55, depthWrite: false });

    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.95, 0)), wireMat);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.34, 0), coreMat);
    core.scale.set(0.7, 1.35, 0.7);
    const ringA = new THREE.Mesh(new THREE.TorusGeometry(1.28, 0.018, 6, 56), ringMat);
    ringA.rotation.x = 1.05;
    const ringB = new THREE.Mesh(new THREE.TorusGeometry(1.52, 0.013, 6, 56, 4.4), ringMat2);
    ringB.rotation.set(0.35, 0.8, 0.4);
    group.add(wire, core, ringA, ringB);

    const runtime: AnomalyRuntime = {
      spec,
      group,
      rings: [ringA, ringB],
      inner: core,
      outer: wire,
      hit: core as unknown as THREE.Mesh,
      mats: [],
      attuned: false,
      visibleFactor: spec.hidden ? 0 : 1,
      rootOpacity: 1,
      baseY: spec.position.y,
    };
    this.registerMaterial(runtime, wireMat, 0.8);
    this.registerMaterial(runtime, coreMat, 0.95);
    this.registerMaterial(runtime, ringMat, 0.7);
    this.registerMaterial(runtime, ringMat2, 0.55);
    this.makeHit(runtime, 1.9);
    runtime.attuned = this.hooks ? this.hooks.isDiscovered(spec.id) : false;
    const firstSpec = spec;
    this.registerInteraction(runtime, firstSpec);
    this.group.add(group);
    return runtime;
  }

  private createLandmark(spec: AnomalySpec): AnomalyRuntime {
    const accent = this.glowColor(this.defAccent, 0.22, 2.2);
    const secondary = this.glowColor(this.defSecondary, 0.08, 1.7);
    const group = new THREE.Group();
    group.position.copy(spec.position);
    group.name = spec.id;
    const rings: THREE.Object3D[] = [];
    let inner: THREE.Object3D | null = null;
    let outer: THREE.Object3D | null = null;
    const mat = new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.95, depthWrite: false });
    const matSoft = new THREE.MeshBasicMaterial({ color: secondary, transparent: true, opacity: 0.8, depthWrite: false });
    const lineMat = new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.9, depthWrite: false });
    const lineMat2 = new THREE.LineBasicMaterial({ color: secondary, transparent: true, opacity: 0.75, depthWrite: false });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x15171d,
      roughness: 0.35,
      metalness: 0.8,
      emissive: new THREE.Color(this.defAccent).multiplyScalar(0.08),
      emissiveIntensity: 0.7,
    });
    const runtime: AnomalyRuntime = {
      spec,
      group,
      rings,
      inner,
      outer,
      hit: null as unknown as THREE.Mesh,
      mats: [],
      attuned: false,
      visibleFactor: 1,
      rootOpacity: 1,
      baseY: spec.position.y,
    };
    const dim = spec.dimension;

    if (dim === 1) {
      // Ash Reliquary: an ember held in a clutch of dark shards
      const ember = new THREE.Mesh(new THREE.IcosahedronGeometry(0.52, 1), mat);
      inner = ember;
      const cage = new THREE.Group();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), i % 2 === 0 ? darkMat : matSoft);
        shard.scale.set(0.55, 1.45, 0.55);
        shard.position.set(Math.cos(a) * 1.05, (i % 3 - 1) * 0.35, Math.sin(a) * 1.05);
        shard.rotation.set(0.2 * i, a, 0.3 + i * 0.2);
        cage.add(shard);
      }
      outer = cage;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.035, 6, 80), matSoft);
      ring.rotation.x = 1.15;
      rings.push(ring);
      const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.012, 6, 80, 4.6), mat);
      ring2.rotation.set(0.35, 0.6, 0.3);
      rings.push(ring2);
      group.add(ember, cage, ring, ring2);
    } else if (dim === 2) {
      // The Fold: nested frames around a bright singularity
      const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2.7, 2.7, 2.7)), lineMat);
      const octa = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.OctahedronGeometry(1.95, 0)), lineMat2);
      const ico = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.28, 0)), lineMat);
      outer = box;
      inner = octa;
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), mat);
      core.scale.set(0.7, 1.35, 0.7);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.95, 0.03, 6, 80), matSoft);
      ring.rotation.x = 1.1;
      rings.push(ring);
      group.add(box, octa, ico, core, ring);
    } else {
      // Frozen Choir: three pale crystal blades around a cyan heart
      const heights = [2.5, 3.4, 2.8];
      for (let i = 0; i < 3; i++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.5, heights[i], 0.24), i === 1 ? matSoft : darkMat);
        const a = (i - 1) * 0.82;
        blade.position.set(a * 1.05, (heights[i] - 3.3) * 0.35, -Math.abs(i - 1) * 0.35 + 0.2);
        blade.rotation.set(0.05 * (i - 1), 0.18 * (i - 1), 0.06 * (i - 1));
        group.add(blade);
        const seam = new THREE.Mesh(new THREE.BoxGeometry(0.07, heights[i] * 0.74, 0.3), mat);
        seam.position.copy(blade.position);
        seam.position.z += 0.02;
        seam.position.y += 0.1;
        seam.rotation.copy(blade.rotation);
        group.add(seam);
      }
      const heart = new THREE.Mesh(new THREE.OctahedronGeometry(0.34, 0), mat);
      heart.position.set(0, 0.15, 0.65);
      inner = heart;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.65, 0.025, 6, 72, 4.8), matSoft);
      ring.rotation.x = 1.25;
      rings.push(ring);
      group.add(heart, ring);
    }

    this.registerMaterial(runtime, mat, 0.95);
    this.registerMaterial(runtime, matSoft, 0.8);
    this.registerMaterial(runtime, lineMat, 0.9);
    this.registerMaterial(runtime, lineMat2, 0.75);
    runtime.mats.push({ mat: darkMat, base: 1 });
    this.makeHit(runtime, 2.55);
    runtime.attuned = this.hooks ? this.hooks.isDiscovered(spec.id) : false;
    this.registerInteraction(runtime, spec);
    this.group.add(group);
    return runtime;
  }

  private registerInteraction(runtime: AnomalyRuntime, spec: AnomalySpec): void {
    const hooks = this.hooks;
    if (!hooks) return;
    const item: Interactable = {
      id: spec.id,
      mesh: runtime.hit,
      hitRadius: spec.kind === 'landmark' ? 2.6 : 1.9,
      verb: 'ATTUNE',
      label: spec.kind === 'landmark' ? 'THE LANDMARK RELIC' : spec.hidden ? 'A HIDDEN ANOMALY' : 'AN ANOMALY',
      range: spec.kind === 'landmark' ? 6.2 : 5.4,
      enabled: () => !runtime.attuned && (spec.kind === 'landmark' || !spec.hidden || runtime.visibleFactor > 0.25),
      onInteract: () => {
        hooks.onAttune(spec);
      },
    };
    this.interaction.add(item);
  }

  /** Called by the game after a successful discovery. */
  markAttuned(id: string): void {
    for (const r of this.runtimes) {
      if (r.spec.id === id) {
        r.attuned = true;
        this.interaction.remove(id);
      }
    }
  }

  update(dt: number, time: number, playerPos: THREE.Vector3, yaw: number): void {
    let bestScore = Infinity;
    let bestLabel = '';
    let bestAngle = 0;
    let bestDist = 0;
    let any = false;

    for (let i = 0; i < this.runtimes.length; i++) {
      const r = this.runtimes[i];
      const spec = r.spec;
      const dx = playerPos.x - spec.position.x;
      const dy = playerPos.y + 1.68 - spec.position.y;
      const dz = playerPos.z - spec.position.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

      // hidden anomalies manifest only when approached
      if (spec.hidden) {
        if (r.attuned) {
          r.visibleFactor = 1;
        } else if (dist < REVEAL_IN) {
          r.visibleFactor = Math.min(1, r.visibleFactor + dt * 1.9);
        } else if (dist > REVEAL_OUT) {
          r.visibleFactor = Math.max(0, r.visibleFactor - dt * 1.6);
        }
        r.group.visible = r.visibleFactor > 0.015;
        const s = 0.72 + r.visibleFactor * 0.28;
        r.group.scale.setScalar(s);
        if (r.visibleFactor <= 0.015) {
          // still contributes a faint sensor reading nearby
        }
      } else {
        r.visibleFactor = 1;
        r.group.visible = true;
      }
      const opacity = r.attuned ? 1 : spec.hidden ? r.visibleFactor : 1;

      if (r.group.visible) {
        r.group.position.y = r.baseY + Math.sin(time * 0.9 + spec.index * 1.7 + spec.dimension) * 0.16;
        if (r.outer) r.outer.rotation.y += dt * (r.attuned ? 0.06 : 0.24);
        if (r.inner) {
          r.inner.rotation.y -= dt * (r.attuned ? 0.1 : 0.33);
          r.inner.rotation.x = Math.sin(time * 0.6 + spec.index) * 0.25;
          const pulse = 1 + Math.sin(time * 2.4 + spec.index) * 0.07;
          if (spec.kind === 'anomaly') r.inner.scale.set(0.7 * pulse, 1.35 * pulse, 0.7 * pulse);
        }
        for (let k = 0; k < r.rings.length; k++) {
          const ring = r.rings[k];
          ring.rotation.z += dt * (k === 0 ? 0.35 : -0.22) * (r.attuned ? 0.35 : 1);
          ring.rotation.y += dt * (k === 0 ? 0.12 : 0.2);
        }
        for (let m = 0; m < r.mats.length; m++) {
          const rm = r.mats[m];
          rm.mat.opacity = rm.base * opacity;
        }
      }

      if (!r.attuned && r.visibleFactor > 0.05) {
        const range = spec.kind === 'landmark' ? 27 : spec.hidden ? 19 : 24;
        if (dist <= range) {
          const lx = dx * Math.cos(yaw) - dz * Math.sin(yaw);
          const lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
          const angle = Math.atan2(lx, -lz);
          const score = dist + Math.abs(angle) * 2.0;
          if (score < bestScore) {
            bestScore = score;
            any = true;
            bestLabel = spec.kind === 'landmark' ? 'LANDMARK' : spec.hidden ? 'FAINT RESONANCE' : 'UNRESOLVED SIGNAL';
            bestAngle = angle;
            bestDist = dist;
          }
        }
      }
    }

    this.sensorActive = any;
    if (any) {
      this.sensorLabel = bestLabel;
      this.sensorAngle = bestAngle;
      this.sensorDistance = bestDist;
    }
  }

  isAnyHiddenRevealed(): boolean {
    for (const r of this.runtimes) {
      if (r.spec.hidden && !r.attuned && r.visibleFactor > 0.25) return true;
    }
    return false;
  }

  /** Refresh discovery flags after loading a save on the same geometry. */
  refreshAttuned(isDiscovered: (id: string) => boolean): void {
    for (const r of this.runtimes) {
      r.attuned = isDiscovered(r.spec.id);
      if (r.attuned) this.interaction.remove(r.spec.id);
    }
  }

  clear(): void {
    for (const r of this.runtimes) {
      this.interaction.remove(r.spec.id);
      r.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
        if (Array.isArray(material)) material.forEach((m) => m.dispose());
        else if (material) material.dispose();
      });
    }
    this.runtimes = [];
    this.group.removeFromParent();
    this.group.clear();
    this.sensorActive = false;
    this.hooks = null;
  }
}
