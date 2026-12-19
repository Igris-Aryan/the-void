import * as THREE from 'three';
import type { GameEvents, EventSystem } from '../core/EventSystem';
import type { DimensionDef } from '../world/DimensionConfigs';
import type { WorldState } from '../core/GameState';
import type { GravitySystem } from './GravitySystem';
import type { PhysicsWorld } from './PhysicsWorld';

export interface MatterSpec {
  id: string;
  kind: number;
  x: number;
  y: number;
  z: number;
  scale: number;
  mass: number;
  resonant: boolean;
}

export interface MoteSpec {
  id: string;
  x: number;
  y: number;
  z: number;
}

export type MatterState = 'dormant' | 'resonant';

export interface MatterBody {
  id: string;
  kind: number;
  slot: number;
  active: boolean;
  persistent: boolean;
  mass: number;
  radius: number;
  scale: number;
  state: MatterState;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  rotation: THREE.Vector3;
  angular: THREE.Vector3;
  anchor: THREE.Vector3;
  inFieldTime: number;
  respawns: number;
  colorLerp: number;
}

interface Mote {
  id: string;
  active: boolean;
  temporary: boolean;
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  scale: number;
  collecting: boolean;
  t: number;
  duration: number;
  gain: number;
  startX: number;
  startY: number;
  startZ: number;
  x: number;
  y: number;
  z: number;
}

const MATTER_CAPACITY = 48;
const MOTE_CAPACITY = 160;
const KINDS = 3;
const KIND_SCALE: ReadonlyArray<readonly [number, number, number]> = [
  [1, 1.18, 1],
  [0.86, 1.34, 0.86],
  [1, 1, 1],
];

/**
 * Dynamic matter and resonance motes. Both use fixed-capacity instanced
 * meshes, so per-frame work is limited to matrix and attribute updates.
 */
export class MatterSystem {
  readonly group = new THREE.Group();
  readonly bodies: MatterBody[] = [];
  private readonly matterMeshes: THREE.InstancedMesh[] = [];
  private readonly matterGeometries: THREE.BufferGeometry[] = [];
  private readonly matterMaterial: THREE.MeshStandardMaterial;
  private readonly moteMesh: THREE.InstancedMesh;
  private readonly moteGeometry: THREE.OctahedronGeometry;
  private readonly moteMaterial: THREE.MeshBasicMaterial;
  private readonly motes: Mote[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly colorTmp = new THREE.Color();
  private readonly dormantColor = new THREE.Color(0x3d4354);
  private readonly resonantColor = new THREE.Color(0xff4058);
  private readonly moteBaseColor = new THREE.Color(0xffe9d6);
  private readonly pointTmp = new THREE.Vector3();

  private worldState: WorldState | null = null;
  private dimension = 0;
  private gravityScale = 0.7;
  private killY = -34;
  private nextSlot: number[] = [0, 0, 0];
  private nextMote = 0;
  private forgedSeq = 0;
  private tempSeq = 0;
  private collectingCount = 0;

  constructor(private readonly events: EventSystem<GameEvents>) {
    this.group.name = 'matter-system';

    const crystal = new THREE.OctahedronGeometry(0.62, 0);
    const shard = new THREE.TetrahedronGeometry(0.76, 0);
    const orb = new THREE.IcosahedronGeometry(0.52, 1);
    this.matterGeometries.push(crystal, shard, orb);
    this.matterMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.55,
      emissive: 0x0b0d14,
      emissiveIntensity: 0.45,
    });

    for (let kind = 0; kind < KINDS; kind++) {
      const mesh = new THREE.InstancedMesh(this.matterGeometries[kind], this.matterMaterial, MATTER_CAPACITY);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      // Explicit broad-phase bounds. Instance matrices are rewritten every frame
      // and a lazily computed sphere can cache all-zero instances, which would
      // make ray casting (disrupt) miss every body.
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 0), 90);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.userData.kind = kind;
      this.matterMeshes.push(mesh);
      this.group.add(mesh);
    }

    this.moteGeometry = new THREE.OctahedronGeometry(0.21, 0);
    this.moteMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
    });
    this.moteMesh = new THREE.InstancedMesh(this.moteGeometry, this.moteMaterial, MOTE_CAPACITY);
    this.moteMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.moteMesh.frustumCulled = false;
    this.moteMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 0), 90);
    this.moteMesh.castShadow = false;
    this.group.add(this.moteMesh);

    // allocate bodies and motes once
    for (let kind = 0; kind < KINDS; kind++) {
      for (let slot = 0; slot < MATTER_CAPACITY; slot++) {
        this.bodies.push({
          id: '',
          kind,
          slot,
          active: false,
          persistent: false,
          mass: 1,
          radius: 0.6,
          scale: 1,
          state: 'dormant',
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          rotation: new THREE.Vector3(),
          angular: new THREE.Vector3(),
          anchor: new THREE.Vector3(),
          inFieldTime: 0,
          respawns: 0,
          colorLerp: 0,
        });
      }
    }
    for (let i = 0; i < MOTE_CAPACITY; i++) {
      this.motes.push({
        id: '',
        active: false,
        temporary: false,
        baseX: 0,
        baseY: 0,
        baseZ: 0,
        phase: 0,
        scale: 1,
        collecting: false,
        t: 0,
        duration: 0.6,
        gain: 8,
        startX: 0,
        startY: 0,
        startZ: 0,
        x: 0,
        y: 0,
        z: 0,
      });
    }
    this.zeroAllInstances();
  }

  /** Initialise the pool for a freshly generated dimension. */
  build(
    def: DimensionDef,
    specs: MatterSpec[],
    moteSpecs: MoteSpec[],
    worldState: WorldState,
    killY: number,
  ): void {
    this.worldState = worldState;
    this.dimension = def.id;
    this.gravityScale = def.matterGravityScale;
    this.killY = killY;
    this.dormantColor.setHex(def.matterDormant);
    this.resonantColor.setHex(def.accent);
    this.moteBaseColor.setHex(def.moteColor);

    for (const b of this.bodies) {
      b.active = false;
      b.id = '';
      b.persistent = false;
      b.colorLerp = 0;
    }
    for (const m of this.motes) {
      m.active = false;
      m.collecting = false;
      m.id = '';
    }
    this.nextSlot = [0, 0, 0];
    this.nextMote = 0;
    this.tempSeq = 0;
    this.collectingCount = 0;
    this.forgedSeq = 0;
    this.zeroAllInstances();

    for (const spec of specs) {
      if (worldState.destroyed.includes(spec.id)) continue;
      const resonant = spec.resonant || worldState.transformed.includes(spec.id);
      this.createBody(spec.id, spec.kind, spec.x, spec.y, spec.z, spec.scale, spec.mass, resonant, false, null, 0);
    }
    for (const rec of worldState.forged) {
      this.createBody(
        rec.id,
        rec.kind,
        rec.x,
        rec.y,
        rec.z,
        rec.scale,
        0.75 + (rec.kind % 3) * 0.12,
        rec.state === 'resonant',
        true,
        rec,
        0,
      );
      const suffix = Number(rec.id.split(':').pop() || '0');
      if (Number.isFinite(suffix)) this.forgedSeq = Math.max(this.forgedSeq, suffix);
    }
    for (const spec of moteSpecs) {
      if (worldState.collected.includes(spec.id)) continue;
      this.createMote(spec.id, spec.x, spec.y, spec.z, false);
    }
    this.flushColors();
  }

  private zeroAllInstances(): void {
    this.dummy.position.set(0, 0, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (const mesh of this.matterMeshes) {
      for (let i = 0; i < MATTER_CAPACITY; i++) mesh.setMatrixAt(i, this.dummy.matrix);
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (let i = 0; i < MOTE_CAPACITY; i++) this.moteMesh.setMatrixAt(i, this.dummy.matrix);
    this.moteMesh.instanceMatrix.needsUpdate = true;
  }

  private createBody(
    id: string,
    kind: number,
    x: number,
    y: number,
    z: number,
    scale: number,
    mass: number,
    resonant: boolean,
    persistent: boolean,
    saved: { vx: number; vy: number; vz: number } | null,
    extraRespawns: number,
  ): MatterBody | null {
    const k = ((kind % KINDS) + KINDS) % KINDS;
    let found: MatterBody | null = null;
    let slot = 0;
    for (let n = 0; n < MATTER_CAPACITY; n++) {
      slot = (this.nextSlot[k] + n) % MATTER_CAPACITY;
      const candidate = this.bodies[k * MATTER_CAPACITY + slot];
      if (!candidate.active) {
        found = candidate;
        this.nextSlot[k] = (slot + 1) % MATTER_CAPACITY;
        break;
      }
    }
    if (!found) return null;
    const b = found;
    b.id = id;
    b.active = true;
    b.persistent = persistent;
    b.mass = mass;
    b.scale = scale;
    b.state = resonant ? 'resonant' : 'dormant';
    b.position.set(x, y, z);
    b.velocity.set(saved?.vx ?? 0, saved?.vy ?? 0, saved?.vz ?? 0);
    b.rotation.set(0.4 + slot * 0.7, slot * 1.13, k * 0.5);
    b.angular.set(0.16 + (slot % 5) * 0.04, 0.22 + (slot % 3) * 0.07, 0.08);
    b.anchor.set(x, y, z);
    b.inFieldTime = 0;
    b.respawns = extraRespawns;
    b.radius = 0.56 * KIND_SCALE[k][0] * scale;
    b.colorLerp = 0;
    this.applyBodyColor(b);
    this.setBodyMatrix(b);
    return b;
  }

  private applyBodyColor(b: MatterBody): void {
    const mesh = this.matterMeshes[b.kind];
    if (b.state === 'resonant') {
      this.colorTmp.copy(this.resonantColor).lerp(WHITE, 0.18);
    } else {
      const variation = 0.78 + ((b.slot * 37) % 17) / 40;
      this.colorTmp.copy(this.dormantColor).multiplyScalar(variation);
    }
    mesh.setColorAt(b.slot, this.colorTmp);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private flushColors(): void {
    for (const mesh of this.matterMeshes) {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private setBodyMatrix(b: MatterBody): void {
    const mesh = this.matterMeshes[b.kind];
    const s = b.active ? b.scale : 0;
    const shape = KIND_SCALE[b.kind];
    this.dummy.position.copy(b.position);
    this.dummy.rotation.set(b.rotation.x, b.rotation.y, b.rotation.z);
    this.dummy.scale.set(shape[0] * s, shape[1] * s, shape[2] * s);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(b.slot, this.dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
  }

  private clearBodyMatrix(b: MatterBody): void {
    this.dummy.position.set(0, 0, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    this.matterMeshes[b.kind].setMatrixAt(b.slot, this.dummy.matrix);
    this.matterMeshes[b.kind].instanceMatrix.needsUpdate = true;
  }

  private createMote(id: string, x: number, y: number, z: number, temporary: boolean, gain = 8): Mote | null {
    let found: Mote | null = null;
    for (let n = 0; n < MOTE_CAPACITY; n++) {
      const idx = (this.nextMote + n) % MOTE_CAPACITY;
      if (!this.motes[idx].active) {
        found = this.motes[idx];
        this.nextMote = (idx + 1) % MOTE_CAPACITY;
        break;
      }
    }
    if (!found) return null;
    found.id = id;
    found.active = true;
    found.temporary = temporary;
    found.baseX = x;
    found.baseY = y;
    found.baseZ = z;
    found.x = x;
    found.y = y;
    found.z = z;
    found.phase = (x * 1.7 + z * 0.9) % 6.28;
    found.scale = temporary ? 0.8 : 1;
    found.collecting = false;
    found.t = 0;
    found.duration = 0.62;
    found.gain = temporary ? 5 : gain;
    return found;
  }

  /** Spawns short-lived motes around a point (used when matter shatters). */
  spawnTemporary(center: THREE.Vector3, count: number, baseGain = 5): number {
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const angle = (i / Math.max(1, count)) * Math.PI * 2 + this.tempSeq * 0.7;
      const radius = 0.55 + (i % 2) * 0.35;
      const m = this.createMote(
        `tmp:${this.dimension}:${++this.tempSeq}`,
        center.x + Math.cos(angle) * radius,
        Math.max(1.2, center.y + 0.25 + (i % 2) * 0.3),
        center.z + Math.sin(angle) * radius,
        true,
        baseGain,
      );
      if (m) spawned++;
    }
    return spawned;
  }

  /**
   * Pick the most relevant mote in the view cone and launch it toward the
   * collector. Returns the world position of the target, or null.
   */
  harvest(origin: THREE.Vector3, forward: THREE.Vector3, range: number): THREE.Vector3 | null {
    let best = -1;
    let bestScore = Infinity;
    for (let i = 0; i < MOTE_CAPACITY; i++) {
      const m = this.motes[i];
      if (!m.active || m.collecting) continue;
      const dx = m.x - origin.x;
      const dy = m.y - origin.y;
      const dz = m.z - origin.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > range || d < 0.05) continue;
      const dot = (dx * forward.x + dy * forward.y + dz * forward.z) / d;
      if (dot < -0.2) continue;
      const score = d + (1 - dot) * 5.5;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) return null;
    const m = this.motes[best];
    m.collecting = true;
    m.t = 0;
    m.duration = 0.5 + Math.min(0.35, Math.hypot(m.x - origin.x, m.y - origin.y, m.z - origin.z) * 0.022);
    m.startX = m.x;
    m.startY = m.y;
    m.startZ = m.z;
    this.collectingCount++;
    return this.pointTmp.set(m.x, m.y, m.z);
  }

  hasCollecting(): boolean {
    return this.collectingCount > 0;
  }

  /** Writes the position of a collecting mote into `out`, returns true if any. */
  getCollectPoint(out: THREE.Vector3): boolean {
    for (let i = 0; i < MOTE_CAPACITY; i++) {
      const m = this.motes[i];
      if (m.active && m.collecting) {
        out.set(m.x, m.y, m.z);
        return true;
      }
    }
    return false;
  }

  getActiveMatterCount(): number {
    let n = 0;
    for (const b of this.bodies) if (b.active) n++;
    return n;
  }

  getActiveMoteCount(): number {
    let n = 0;
    for (const m of this.motes) if (m.active && !m.collecting) n++;
    return n;
  }

  /** Ray cast against dynamic matter. `lastRayDistance` is 0 when nothing hit. */
  raycastBody(raycaster: THREE.Raycaster): MatterBody | null {
    this.lastRayDistance = 0;
    const hits = raycaster.intersectObjects(this.matterMeshes, false);
    for (const hit of hits) {
      if (hit.instanceId === undefined) continue;
      const kind = hit.object.userData.kind as number;
      const body = this.bodies[kind * MATTER_CAPACITY + hit.instanceId];
      if (body && body.active) {
        this.lastRayDistance = hit.distance;
        return body;
      }
    }
    return null;
  }
  lastRayDistance = 0;

  /**
   * Spawn forged matter near a target point. Returns the new body or null when
   * the pool is full or the point is outside the walkable sector.
   */
  spawnForged(point: THREE.Vector3, kind: number): MatterBody | null {
    if (!this.worldState) return null;
    const radial = Math.hypot(point.x, point.z);
    const clampR = 25.5;
    if (radial > clampR) {
      const k = clampR / radial;
      this.pointTmp.set(point.x * k, point.y, point.z * k);
    } else {
      this.pointTmp.copy(point);
    }
    const px = this.pointTmp.x;
    const py = Math.max(1.3, Math.min(7.5, this.pointTmp.y));
    const pz = this.pointTmp.z;
    const id = `forged:${this.dimension}:${++this.forgedSeq}`;
    const body = this.createBody(id, kind, px, py, pz, 0.9 + ((this.forgedSeq * 3) % 5) * 0.06, 0.8, false, true, null, 0);
    if (!body) return null;
    body.angular.set(0.3, 0.5, 0.15);
    const ws = this.worldState;
    ws.forged.push({
      id,
      kind: body.kind,
      x: px,
      y: py,
      z: pz,
      vx: 0,
      vy: 0,
      vz: 0,
      state: 'dormant',
      scale: body.scale,
    });
    return body;
  }

  /** Shatter a body: real removal, saved state, and a few release motes. */
  disrupt(body: MatterBody): boolean {
    if (!body.active) return false;
    body.active = false;
    this.clearBodyMatrix(body);
    if (this.worldState) {
      if (body.persistent) {
        const idx = this.worldState.forged.findIndex((f) => f.id === body.id);
        if (idx >= 0) this.worldState.forged.splice(idx, 1);
      } else if (!this.worldState.destroyed.includes(body.id)) {
        this.worldState.destroyed.push(body.id);
      }
    }
    this.pointTmp.copy(body.position);
    this.events.emit('matter:destroyed', {
      id: body.id,
      position: this.pointTmp,
      kind: body.kind,
      scale: body.scale,
    });
    body.id = '';
    return true;
  }

  private makeResonant(b: MatterBody): void {
    b.state = 'resonant';
    b.scale *= 1.14;
    b.mass *= 0.9;
    this.applyBodyColor(b);
    if (this.worldState) {
      const ws = this.worldState;
      if (b.persistent) {
        const rec = ws.forged.find((f) => f.id === b.id);
        if (rec) rec.state = 'resonant';
      } else if (!ws.transformed.includes(b.id)) {
        ws.transformed.push(b.id);
      }
    }
    this.events.emit('matter:transformed', { id: b.id, position: b.position });
  }

  /**
   * Advance matter physics and mote motion. Gravity field forces are applied
   * here (after resetting in-field timers) so the state change is consistent.
   */
  update(
    dt: number,
    time: number,
    physics: PhysicsWorld,
    gravity: GravitySystem,
  ): void {
    const gBase = gravity.currentGravity * this.gravityScale;

    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      if (!b.active) continue;
      b.velocity.y -= gBase * dt;
      // gentle drag keeps floating matter composed rather than ballistic
      const drag = Math.exp(-0.12 * dt);
      b.velocity.x *= drag;
      b.velocity.z *= drag;
      b.velocity.y *= Math.exp(-0.04 * dt);
    }

    gravity.applyField(dt, this.bodies);

    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      if (!b.active) continue;
      if (b.inFieldTime > 0) {
        // lower damping inside an active field so orbits can form
        const damp = Math.exp(-0.18 * dt);
        b.velocity.x *= damp;
        b.velocity.z *= damp;
        b.velocity.y *= damp;
      }
      if (b.inFieldTime >= 1.05 && b.state === 'dormant') {
        this.makeResonant(b);
      }
      b.position.x += b.velocity.x * dt;
      b.position.y += b.velocity.y * dt;
      b.position.z += b.velocity.z * dt;
      b.rotation.x += b.angular.x * dt;
      b.rotation.y += b.angular.y * dt;
      b.rotation.z += b.angular.z * dt;

      const grounded = physics.resolveSphere(b.position, b.velocity, b.radius, 0.34);
      if (grounded) {
        b.velocity.x *= Math.exp(-2.2 * dt);
        b.velocity.z *= Math.exp(-2.2 * dt);
        const spinDamp = Math.exp(-1.3 * dt);
        b.angular.x *= spinDamp;
        b.angular.y *= spinDamp;
        b.angular.z *= spinDamp;
      }
      // keep matter inside a generous cylinder around the platform sector
      const radial = Math.hypot(b.position.x, b.position.z);
      if (radial > 34 && b.inFieldTime <= 0) {
        const k = 34 / radial;
        b.position.x *= k;
        b.position.z *= k;
        b.velocity.x *= -0.2;
        b.velocity.z *= -0.2;
      }
      if (b.position.y < this.killY) {
        b.respawns++;
        b.position.copy(b.anchor);
        b.velocity.set(0, 0, 0);
        b.inFieldTime = 0;
      }
      if (b.position.y > 28) {
        b.position.y = 28;
        b.velocity.y = Math.min(0, b.velocity.y);
      }
      this.setBodyMatrix(b);
    }
    // Keep spawned records reasonably current without per-frame serialization:
    // saving collects live positions from active persistent bodies instead.

    this.updateMotes(dt, time, gravity);
  }

  private updateMotes(dt: number, time: number, gravity: GravitySystem): void {
    const targetX = gravity.fieldActive ? gravity.fieldTarget.x : 0;
    void targetX;
    for (let i = 0; i < MOTE_CAPACITY; i++) {
      const m = this.motes[i];
      if (!m.active) continue;
      if (m.collecting) {
        m.t += dt;
        const k = Math.min(1, m.t / m.duration);
        const e = k * k * (3 - 2 * k);
        // Collection target is the player camera; stored by AbilityManager.
        m.x = m.startX + (this.collectTarget.x - m.startX) * e;
        m.y = m.startY + (this.collectTarget.y - m.startY) * e + Math.sin(k * Math.PI) * 0.35;
        m.z = m.startZ + (this.collectTarget.z - m.startZ) * e;
        this.dummy.position.set(m.x, m.y, m.z);
        this.dummy.rotation.set(time * 3.0 + m.phase, time * 4.0 + m.phase, 0);
        const s = m.scale * (1 - e * 0.72);
        this.dummy.scale.set(s, s * 1.35, s);
        this.dummy.updateMatrix();
        this.moteMesh.setMatrixAt(i, this.dummy.matrix);
        if (k >= 1) {
          m.active = false;
          m.collecting = false;
          this.collectingCount = Math.max(0, this.collectingCount - 1);
          this.dummy.position.set(0, 0, 0);
          this.dummy.scale.set(0, 0, 0);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.updateMatrix();
          this.moteMesh.setMatrixAt(i, this.dummy.matrix);
          this.pointTmp.set(m.x, m.y, m.z);
          this.events.emit('mote:collected', {
            gain: m.gain,
            temporary: m.temporary,
            position: this.pointTmp,
          });
          // persist permanent collection
          if (!m.temporary && this.worldState && !this.worldState.collected.includes(m.id)) {
            this.worldState.collected.push(m.id);
          }
          m.id = '';
        }
      } else {
        m.x = m.baseX;
        m.z = m.baseZ;
        m.y = m.baseY + Math.sin(time * 1.05 + m.phase) * 0.26;
        const pulse = 0.9 + 0.12 * Math.sin(time * 2.2 + m.phase);
        this.dummy.position.set(m.x, m.y, m.z);
        this.dummy.rotation.set(time * 0.5 + m.phase, time * 0.9 + m.phase * 1.3, time * 0.3);
        this.dummy.scale.set(m.scale * pulse, m.scale * pulse * 1.5, m.scale * pulse);
        this.dummy.updateMatrix();
        this.moteMesh.setMatrixAt(i, this.dummy.matrix);
      }
    }
    this.moteMesh.instanceMatrix.needsUpdate = true;
  }

  readonly collectTarget = new THREE.Vector3();

  /** Update live persistent records just before saving. */
  serializeForged(): WorldState['forged'] {
    const out: WorldState['forged'] = [];
    for (const b of this.bodies) {
      if (!b.active || !b.persistent) continue;
      out.push({
        id: b.id,
        kind: b.kind,
        x: b.position.x,
        y: b.position.y,
        z: b.position.z,
        vx: b.velocity.x,
        vy: b.velocity.y,
        vz: b.velocity.z,
        state: b.state,
        scale: b.scale,
      });
    }
    return out;
  }

  setCollectPoint(x: number, y: number, z: number): void {
    this.collectTarget.set(x, y, z);
  }

  /** Number of live bodies by state (used for world info). */
  countByState(): { dormant: number; resonant: number } {
    let dormant = 0;
    let resonant = 0;
    for (const b of this.bodies) {
      if (!b.active) continue;
      if (b.state === 'resonant') resonant++;
      else dormant++;
    }
    return { dormant, resonant };
  }

  /** Resets visual state; geometry and materials are owned for the whole session. */
  clear(): void {
    for (const b of this.bodies) {
      b.active = false;
      b.id = '';
    }
    for (const m of this.motes) {
      m.active = false;
      m.collecting = false;
    }
    this.collectingCount = 0;
    this.worldState = null;
    this.zeroAllInstances();
  }

  dispose(): void {
    this.clear();
    for (const g of this.matterGeometries) g.dispose();
    this.matterMaterial.dispose();
    this.moteGeometry.dispose();
    this.moteMaterial.dispose();
    this.group.removeFromParent();
  }
}

const WHITE = new THREE.Color(0xffffff);
