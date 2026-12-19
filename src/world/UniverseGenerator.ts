import * as THREE from 'three';
import type { GeneratorConfig, WorldState } from '../core/GameState';
import {
  makeCyl,
  makeObb,
  type Collider,
} from '../physics/PhysicsWorld';
import type { MatterSpec, MoteSpec } from '../physics/MatterSystem';
import type { DimensionDef } from './DimensionConfigs';

export const PLATFORM_RADIUS = 28;
export const SATELLITE_RADIUS = 7;
export const SATELLITE_ORBIT = 39;
export const PORTAL_ORBIT = 40.4;
export const PORTAL_Y = 2.15;
export const ARRIVAL_ORBIT = 37.2;
export const LANDMARK_Z = 18.5;
export const KILL_Y = -34;

export interface PortalSpot {
  position: THREE.Vector3;
  rotationY: number;
  arrival: THREE.Vector3;
  arrivalYaw: number;
}

export interface AnomalySpec {
  id: string;
  index: number;
  kind: 'anomaly' | 'landmark';
  hidden: boolean;
  position: THREE.Vector3;
  rotationY: number;
  dimension: number;
}

export interface CoreRuntime {
  hitMesh: THREE.Mesh;
  light: THREE.PointLight;
}

export interface GeneratedWorld {
  root: THREE.Group;
  colliders: Collider[];
  matterSpecs: MatterSpec[];
  moteSpecs: MoteSpec[];
  anomalies: AnomalySpec[];
  landmark: AnomalySpec | null;
  portalSpots: Map<number, PortalSpot>;
  core: CoreRuntime | null;
  spawn: { position: THREE.Vector3; yaw: number };
  killY: number;
  update: (dt: number, time: number) => void;
}

type ProgressFn = (value: number) => void;

interface TransformItem {
  x: number;
  y: number;
  z: number;
  sx?: number;
  sy?: number;
  sz?: number;
  rx?: number;
  ry?: number;
  rz?: number;
}

interface WorldMaterials {
  platform: THREE.MeshStandardMaterial;
  platformSat: THREE.MeshStandardMaterial;
  edge: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  far: THREE.MeshStandardMaterial;
  rock: THREE.MeshStandardMaterial;
  pale: THREE.MeshStandardMaterial;
  inlayAccent: THREE.MeshBasicMaterial;
  inlaySecondary: THREE.MeshBasicMaterial;
  tick: THREE.MeshBasicMaterial;
  accentGlow: THREE.MeshBasicMaterial;
  secondaryGlow: THREE.MeshBasicMaterial;
  accentDim: THREE.MeshBasicMaterial;
  lineAccent: THREE.LineBasicMaterial;
  lineSecondary: THREE.LineBasicMaterial;
  hit: THREE.MeshBasicMaterial;
}

class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1 - 1e-9));
  }
}

export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function anomalyCountFor(def: DimensionDef, config: GeneratorConfig): number {
  return Math.max(1, Math.min(5, Math.round(def.baseAnomalies + (config.anomalyFrequency - 1) * 2)));
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function angleDistance(a: number, b: number): number {
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

/**
 * Deterministic composer. A seed, a dimension and a preset fully determine
 * the geometry, physics colliders and gameplay object placement. Generation
 * is split into short slices so the frame loop never freezes.
 */
export class UniverseGenerator {
  private def!: DimensionDef;
  private config!: GeneratorConfig;
  private rng!: Rng;
  private mats!: WorldMaterials;
  private root!: THREE.Group;
  private colliders: Collider[] = [];
  private updaters: Array<(time: number, dt: number) => void> = [];
  private matterSpecs: MatterSpec[] = [];
  private moteSpecs: MoteSpec[] = [];
  private anomalies: AnomalySpec[] = [];
  private landmark: AnomalySpec | null = null;
  private portalSpots = new Map<number, PortalSpot>();
  private core: CoreRuntime | null = null;
  private readonly dummy = new THREE.Object3D();

  async generate(
    def: DimensionDef,
    config: GeneratorConfig,
    onProgress?: ProgressFn,
  ): Promise<GeneratedWorld> {
    this.def = def;
    this.config = config;
    this.rng = new Rng(hashString(`${config.seed}::${def.id}::${config.preset}::v1`));
    this.root = new THREE.Group();
    this.root.name = `dimension-${def.id}`;
    this.colliders = [];
    this.updaters = [];
    this.matterSpecs = [];
    this.moteSpecs = [];
    this.anomalies = [];
    this.landmark = null;
    this.portalSpots = new Map();
    this.core = null;
    this.mats = this.createMaterials();

    const report = (v: number): void => {
      if (onProgress) onProgress(v);
    };

    report(0.04);
    await yieldToBrowser();
    this.buildBase();
    report(0.3);
    await yieldToBrowser();
    this.buildPresetKit();
    report(0.52);
    await yieldToBrowser();
    this.buildSignature();
    report(0.72);
    await yieldToBrowser();
    this.buildGameplayObjects();
    report(0.9);
    await yieldToBrowser();

    const updaters = this.updaters;
    const update = (dt: number, time: number): void => {
      for (let i = 0; i < updaters.length; i++) updaters[i](time, dt);
    };

    report(1);
    const dim = def.id;
    return {
      root: this.root,
      colliders: this.colliders,
      matterSpecs: this.matterSpecs,
      moteSpecs: this.moteSpecs,
      anomalies: this.anomalies,
      landmark: this.landmark,
      portalSpots: this.portalSpots,
      core: this.core,
      spawn: dim === 0 ? { position: new THREE.Vector3(0, 0.01, 10), yaw: 0 } : { position: new THREE.Vector3(0, 0.01, 11.5), yaw: 0 },
      killY: KILL_Y,
      update,
    };
  }

  // ------------------------------------------------------------------ materials

  private createMaterials(): WorldMaterials {
    const def = this.def;
    const accent = new THREE.Color(def.accent);
    const secondary = new THREE.Color(def.secondary);
    const white = new THREE.Color(0xffffff);
    const glowAccent = accent.clone().lerp(white, 0.22).multiplyScalar(2.4);
    const glowSecondary = secondary.clone().multiplyScalar(1.7);
    const platform = new THREE.MeshStandardMaterial({
      color: def.platformColor,
      roughness: 0.46,
      metalness: 0.74,
    });
    const platformSat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(def.platformColor).multiplyScalar(1.12),
      roughness: 0.44,
      metalness: 0.76,
    });
    const depthMat = (k: number, rough: number, metal: number, flat = false): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(def.platformColor).multiplyScalar(k),
        roughness: rough,
        metalness: metal,
        flatShading: flat,
      });
    return {
      platform,
      platformSat,
      edge: depthMat(0.72, 0.32, 0.86),
      dark: depthMat(0.85, 0.52, 0.62),
      far: depthMat(0.62, 0.86, 0.3),
      rock: depthMat(0.95, 0.92, 0.16, true),
      pale: new THREE.MeshStandardMaterial({
        color: new THREE.Color(def.platformColor).lerp(secondary, 0.22),
        roughness: 0.28,
        metalness: 0.5,
        emissive: new THREE.Color(def.secondary).multiplyScalar(0.05),
        emissiveIntensity: 0.6,
        flatShading: true,
      }),
      inlayAccent: new THREE.MeshBasicMaterial({
        color: accent.clone().lerp(white, 0.1).multiplyScalar(1.15),
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      inlaySecondary: new THREE.MeshBasicMaterial({
        color: secondary.clone().multiplyScalar(0.9),
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      tick: new THREE.MeshBasicMaterial({
        color: accent.clone().lerp(white, 0.3).multiplyScalar(1.1),
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      accentGlow: new THREE.MeshBasicMaterial({ color: glowAccent }),
      secondaryGlow: new THREE.MeshBasicMaterial({ color: glowSecondary }),
      accentDim: new THREE.MeshBasicMaterial({
        color: accent.clone().lerp(white, 0.08).multiplyScalar(0.95),
        transparent: true,
        opacity: 0.62,
      }),
      lineAccent: new THREE.LineBasicMaterial({ color: glowAccent, transparent: true, opacity: 0.85 }),
      lineSecondary: new THREE.LineBasicMaterial({ color: glowSecondary, transparent: true, opacity: 0.7 }),
      hit: new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        colorWrite: false,
      }),
    };
  }

  // ------------------------------------------------------------------ helpers

  private addInstances(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    items: TransformItem[],
    parent: THREE.Object3D = this.root,
    shadows = false,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, items.length));
    mesh.count = items.length;
    for (let i = 0; i < items.length; i++) {
      const t = items[i];
      this.dummy.position.set(t.x, t.y, t.z);
      this.dummy.rotation.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
      this.dummy.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = shadows;
    mesh.receiveShadow = false;
    parent.add(mesh);
    return mesh;
  }

  private addRing(
    radius: number,
    width: number,
    material: THREE.Material,
    x: number,
    z: number,
    y = 0.02,
    parent: THREE.Object3D = this.root,
  ): THREE.Mesh {
    const geo = new THREE.RingGeometry(radius - width / 2, radius + width / 2, 128);
    const mesh = new THREE.Mesh(geo, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private addDrifter(
    object: THREE.Object3D,
    options: { bob?: number; bobSpeed?: number; rotY?: number; rotX?: number; phase?: number },
  ): void {
    const baseY = object.position.y;
    const bob = options.bob ?? 0.4;
    const bobSpeed = options.bobSpeed ?? 0.25;
    const rotY = options.rotY ?? 0;
    const rotX = options.rotX ?? 0;
    const phase = options.phase ?? 0;
    this.updaters.push((time, dt) => {
      object.position.y = baseY + Math.sin(time * bobSpeed + phase) * bob;
      object.rotation.y += rotY * dt;
      object.rotation.x += rotX * dt;
    });
  }

  // ------------------------------------------------------------------ base

  private buildBase(): void {
    const def = this.def;
    const rng = this.rng;
    const mats = this.mats;
    const drift = this.config.driftSpeed;

    // main platform
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(PLATFORM_RADIUS, PLATFORM_RADIUS + 0.7, 2.4, 96, 1), mats.platform);
    disc.position.y = -1.2;
    disc.receiveShadow = true;
    this.root.add(disc);
    this.colliders.push(makeCyl(0, 0, PLATFORM_RADIUS, -2.4, 0));

    const rim = new THREE.Mesh(new THREE.TorusGeometry(PLATFORM_RADIUS + 0.06, 0.3, 8, 128), mats.edge);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = -0.26;
    rim.castShadow = false;
    this.root.add(rim);

    // underside taper / engine-like keel for scale from the platform edge
    const keel = new THREE.Mesh(new THREE.CylinderGeometry(PLATFORM_RADIUS * 0.82, PLATFORM_RADIUS * 0.36, 7, 64, 1, true), mats.edge);
    keel.position.y = -5.6;
    this.root.add(keel);

    this.addRing(25.4, 0.1, mats.inlayAccent, 0, 0);
    this.addRing(17.4, 0.06, mats.inlaySecondary, 0, 0);
    this.addRing(8.6, 0.08, mats.inlayAccent, 0, 0);
    this.addRing(5.6, 0.035, mats.inlaySecondary, 0, 0);

    // instrument ticks around the 22m ring
    const ticks: TransformItem[] = [];
    const majorTicks: TransformItem[] = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const major = i % 9 === 0;
      const len = major ? 1.2 : 0.55;
      const item: TransformItem = {
        x: Math.cos(a) * 22.6,
        y: 0.025,
        z: Math.sin(a) * 22.6,
        sx: major ? 0.09 : 0.055,
        sy: 0.02,
        sz: len,
        ry: Math.PI / 2 - a,
      };
      if (major) majorTicks.push(item);
      else ticks.push(item);
    }
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.tick, ticks);
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.inlayAccent, majorTicks);

    // portal satellites and causeways
    for (const portal of def.portals) {
      const a = portal.angle;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const sx = ca * SATELLITE_ORBIT;
      const sz = sa * SATELLITE_ORBIT;
      const sat = new THREE.Mesh(new THREE.CylinderGeometry(SATELLITE_RADIUS, SATELLITE_RADIUS + 0.35, 2, 64, 1), mats.platformSat);
      sat.position.set(sx, -1, sz);
      sat.receiveShadow = true;
      this.root.add(sat);
      this.colliders.push(makeCyl(sx, sz, SATELLITE_RADIUS, -2, 0));
      this.addRing(5.3, 0.08, mats.inlayAccent, sx, sz, 0.022);
      this.addRing(2.6, 0.045, mats.inlaySecondary, sx, sz, 0.024);
      const satRim = new THREE.Mesh(new THREE.TorusGeometry(SATELLITE_RADIUS + 0.02, 0.18, 6, 64), mats.edge);
      satRim.rotation.x = Math.PI / 2;
      satRim.position.set(sx, -0.2, sz);
      this.root.add(satRim);

      // causeway between main disc and satellite
      const cStart = PLATFORM_RADIUS - 0.35;
      const cEnd = SATELLITE_ORBIT - SATELLITE_RADIUS + 0.04;
      const cLen = cEnd - cStart;
      const cMid = (cStart + cEnd) / 2;
      const cx = ca * cMid;
      const cz = sa * cMid;
      const rotY = -a;
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(cLen + 0.02, 0.5, 4.2), mats.platform);
      bridge.position.set(cx, -0.25, cz);
      bridge.rotation.y = rotY;
      bridge.receiveShadow = true;
      this.root.add(bridge);
      this.colliders.push(makeObb(cx, -0.25, cz, cLen / 2, 0.25, 2.1, rotY));

      const railL = new THREE.Mesh(new THREE.BoxGeometry(cLen - 0.25, 0.05, 0.07), mats.accentDim);
      const railR = railL.clone();
      const px = -sa * 1.92;
      const pz = ca * 1.92;
      railL.position.set(cx + px, -0.02, cz + pz);
      railR.position.set(cx - px, -0.02, cz - pz);
      railL.rotation.y = rotY;
      railR.rotation.y = rotY;
      this.root.add(railL, railR);

      const portalX = ca * PORTAL_ORBIT;
      const portalZ = sa * PORTAL_ORBIT;
      const arrivalR = ARRIVAL_ORBIT;
      this.portalSpots.set(portal.to, {
        position: new THREE.Vector3(portalX, PORTAL_Y, portalZ),
        rotationY: -a - Math.PI / 2,
        arrival: new THREE.Vector3(ca * arrivalR, 0.01, sa * arrivalR),
        arrivalYaw: Math.PI / 2 - a,
      });
    }

    if (def.id === 0) {
      this.buildCore();
    } else {
      this.buildLandmarkPedestal();
    }

    // slow ambient light independent of gameplay
    this.updaters.push((time) => {
      const k = 1 + Math.sin(time * 0.23) * 0.02 * drift;
      void k;
    });
  }

  private buildLandmarkPedestal(): void {
    const mats = this.mats;
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.5, 0.55, 6), mats.edge);
    pedestal.position.set(0, 0.275, LANDMARK_Z);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    this.root.add(pedestal);
    this.colliders.push(makeCyl(0, LANDMARK_Z, 1.5, 0, 0.55));
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.08, 6), mats.platformSat);
    top.position.set(0, 0.15, LANDMARK_Z);
    top.receiveShadow = true;
    this.root.add(top);
    this.addRing(2.25, 0.07, mats.inlayAccent, 0, LANDMARK_Z, 0.022);
    this.addRing(1.9, 0.035, mats.inlaySecondary, 0, LANDMARK_Z, 0.025);
  }

  private buildCore(): void {
    const mats = this.mats;
    const def = this.def;
    const coreX = 0;
    const coreZ = -10;
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.65, 0.9, 48), mats.edge);
    plinth.position.set(coreX, 0.45, coreZ);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    this.root.add(plinth);
    this.colliders.push(makeCyl(coreX, coreZ, 2.4, 0, 0.9));
    this.addRing(2.75, 0.09, mats.inlayAccent, coreX, coreZ, 0.025);
    this.addRing(3.6, 0.05, mats.inlaySecondary, coreX, coreZ, 0.025);
    const plinthRing = new THREE.Mesh(new THREE.TorusGeometry(2.12, 0.055, 6, 64), mats.accentGlow);
    plinthRing.rotation.x = Math.PI / 2;
    plinthRing.position.set(coreX, 0.94, coreZ);
    this.root.add(plinthRing);

    const center = new THREE.Vector3(coreX, 4.5, coreZ);
    const coreGroup = new THREE.Group();
    coreGroup.position.copy(center);
    this.root.add(coreGroup);

    const accentColor = new THREE.Color(def.accent);
    const secondaryColor = new THREE.Color(def.secondary);
    const orbMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: accentColor.clone() },
        uColorB: { value: accentColor.clone().lerp(new THREE.Color(0xfff3ea), 0.72) },
        uColorC: { value: secondaryColor.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vPos;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vPos = position;
          vNormal = normalize(normalMatrix * normal);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        uniform vec3 uColorC;
        varying vec3 vPos;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec3 p = normalize(vPos);
          float n1 = sin(p.x * 4.2 + uTime * 0.7) * sin(p.y * 3.7 - uTime * 0.5) * sin(p.z * 4.6 + uTime * 0.35);
          float n2 = sin(p.x * 9.0 - uTime * 1.1 + p.y * 7.0) * 0.5 + 0.5;
          float core = smoothstep(-0.25, 0.85, n1 * 0.75 + n2 * 0.35);
          float fres = pow(1.0 - max(dot(normalize(vNormal), normalize(vView)), 0.0), 2.0);
          vec3 col = mix(uColorA * 0.28, uColorB, core);
          col += uColorA * fres * 2.4;
          col += uColorC * pow(n2, 6.0) * 0.65;
          gl_FragColor = vec4(col * 1.55, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(1.22, 5), orbMat);
    orb.castShadow = false;
    coreGroup.add(orb);

    const ringMat = new THREE.MeshBasicMaterial({
      color: accentColor.clone().lerp(new THREE.Color(0xffffff), 0.25).multiplyScalar(2.2),
      toneMapped: true,
    });
    const ringMat2 = new THREE.MeshBasicMaterial({
      color: secondaryColor.clone().multiplyScalar(1.4),
      transparent: true,
      opacity: 0.8,
    });
    const ringA = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.035, 8, 120), ringMat);
    const ringB = new THREE.Mesh(new THREE.TorusGeometry(3.05, 0.024, 8, 120), ringMat2);
    const ringC = new THREE.Mesh(new THREE.TorusGeometry(3.55, 0.018, 6, 140, 3.7), ringMat2);
    const ringA2 = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.12, 6, 64, 0.42), ringMat);
    ringA.rotation.set(1.08, 0.2, 0);
    ringB.rotation.set(0.45, 0.9, 0.3);
    ringC.rotation.set(1.45, -0.5, 0.2);
    ringA2.rotation.set(1.08, 0.2, 0);
    // put the heavy arc segment together with ring A
    const ringAHolder = new THREE.Group();
    ringAHolder.add(ringA, ringA2);
    coreGroup.add(ringAHolder, ringB, ringC);

    const shardMat = this.mats.accentDim;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), i % 2 === 0 ? shardMat : this.mats.secondaryGlow);
      shard.position.set(Math.cos(a) * 3.3, Math.sin(a * 1.7) * 0.5, Math.sin(a) * 3.3);
      shard.scale.set(0.6, 1.7, 0.6);
      coreGroup.add(shard);
    }

    const light = new THREE.PointLight(def.accent, 150, 52, 2);
    light.position.set(coreX, 4.5, coreZ + 0.5);
    this.root.add(light);

    const hitMesh = new THREE.Mesh(new THREE.SphereGeometry(3.1, 16, 12), mats.hit);
    hitMesh.position.copy(center);
    hitMesh.name = 'core-hit';
    this.root.add(hitMesh);
    this.core = { hitMesh, light };

    this.updaters.push((time) => {
      orbMat.uniforms.uTime.value = time;
      orb.rotation.y = time * 0.12;
      orb.position.y = Math.sin(time * 0.8) * 0.11;
      ringAHolder.rotation.y = time * 0.2;
      ringAHolder.rotation.z = Math.sin(time * 0.35) * 0.08;
      ringB.rotation.x = 0.45 + Math.sin(time * 0.27) * 0.22;
      ringB.rotation.y = 0.9 + time * 0.1;
      ringC.rotation.z = 0.2 - time * 0.06;
      light.intensity = 132 + Math.sin(time * 1.6) * 20 + Math.sin(time * 0.43) * 14;
      coreGroup.children.forEach((child, idx) => {
        if (idx >= 3) {
          const k = idx - 3;
          const a = (k / 4) * Math.PI * 2 + 0.4 + time * 0.22;
          child.position.set(Math.cos(a) * 3.3, Math.sin(a * 1.7 + time * 0.4) * 0.5, Math.sin(a) * 3.3);
          child.rotation.y = time * 0.7 + k;
        }
      });
    });
  }

  // ------------------------------------------------------------------ preset kits

  private isClearOfPortals(angle: number, margin: number): boolean {
    for (const p of this.def.portals) {
      if (angleDistance(angle, p.angle) < margin) return false;
    }
    return true;
  }

  private buildPresetKit(): void {
    switch (this.config.preset) {
      case 'monolith':
        this.buildMonolithKit();
        break;
      case 'shards':
        this.buildShardKit();
        break;
      case 'lattice':
        this.buildLatticeKit();
        break;
      case 'fracture':
        this.buildFractureKit();
        break;
    }
  }

  private buildMonolithKit(): void {
    const rng = this.rng;
    const mats = this.mats;
    const density = this.config.structureDensity;
    const drift = this.config.driftSpeed;
    const slabs: TransformItem[] = [];
    const strips: TransformItem[] = [];
    const slots = 28;
    for (let i = 0; i < slots; i++) {
      const baseAngle = (i / slots) * Math.PI * 2 + rng.range(-0.06, 0.06);
      if (!this.isClearOfPortals(baseAngle, 0.25)) continue;
      if (rng.next() > 0.55 + density * 0.3) continue;
      const a = baseAngle;
      const radius = 31.6 + rng.range(0, 5.2);
      const h = (6.5 + rng.next() * 16.5) * (0.7 + density * 0.32);
      const w = 1.5 + rng.range(0, 1.8);
      const d = 0.7 + rng.range(0, 0.8);
      const baseY = -7 - rng.range(0, 3);
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;
      const ry = Math.PI / 2 - a + rng.range(-0.22, 0.22);
      const rz = rng.range(-0.07, 0.07);
      slabs.push({ x, y: baseY + h / 2, z, sx: w, sy: h, sz: d, ry, rz });
      strips.push({
        x,
        y: baseY + h * 0.58,
        z,
        sx: w * 0.055,
        sy: h * 0.52,
        sz: d + 0.06,
        ry,
        rz,
      });
    }
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.dark, slabs);
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.accentGlow, strips);

    // distant sentinel slabs
    const sentinels: TransformItem[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + rng.range(-0.2, 0.2);
      const radius = 62 + rng.range(0, 26);
      const h = 26 + rng.next() * 34;
      sentinels.push({
        x: Math.cos(a) * radius,
        y: -16 + h / 2,
        z: Math.sin(a) * radius,
        sx: 4.5 + rng.next() * 4.5,
        sy: h,
        sz: 1.6 + rng.next() * 1.6,
        ry: Math.PI / 2 - a + rng.range(-0.3, 0.3),
        rz: rng.range(-0.12, 0.12),
      });
    }
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.far, sentinels);

    // broken orbital arcs
    const arcs: Array<[number, number, number, number, number, number, number, number]> = [
      [44, 0.55, 4.7, 20, 15, -52, 1.1, 0.25],
      [33, 0.4, 3.9, -34, 11, -30, 0.55, -0.8],
      [26, 0.3, 4.3, 22, 20, 36, 1.35, 0.5],
    ];
    arcs.forEach((a, idx) => {
      const [radius, tube, arc, x, y, z, rx, rz] = a;
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.set(rx, idx * 0.7, rz);
      const arcMesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, 72, arc), mats.far);
      const accentMesh = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.09, 6, 72, arc), idx % 2 === 0 ? mats.accentGlow : mats.secondaryGlow);
      accentMesh.position.z = tube * 0.65;
      g.add(arcMesh, accentMesh);
      this.root.add(g);
      this.addDrifter(g, { bob: 0.5, bobSpeed: 0.15 + idx * 0.03, rotY: (idx % 2 === 0 ? 1 : -1) * 0.012 * drift, phase: idx * 1.7 });
    });
  }

  private buildShardKit(): void {
    const rng = this.rng;
    const mats = this.mats;
    const density = this.config.structureDensity;
    const drift = this.config.driftSpeed;

    const shardGroup = new THREE.Group();
    this.root.add(shardGroup);
    const shards: TransformItem[] = [];
    const count = Math.round(46 + density * 22);
    for (let i = 0; i < count; i++) {
      const a = rng.range(0, Math.PI * 2);
      const radius = 32.5 + rng.next() * 40;
      const size = 0.55 + rng.next() * rng.next() * 4.2;
      shards.push({
        x: Math.cos(a) * radius,
        y: -8 + rng.next() * 28,
        z: Math.sin(a) * radius,
        sx: size * (0.7 + rng.next() * 0.7),
        sy: size * (0.55 + rng.next() * 0.9),
        sz: size * (0.7 + rng.next() * 0.6),
        rx: rng.range(0, 6.28),
        ry: rng.range(0, 6.28),
        rz: rng.range(0, 6.28),
      });
    }
    this.addInstances(new THREE.IcosahedronGeometry(1, 0), mats.rock, shards, shardGroup);
    const glints: TransformItem[] = [];
    for (let i = 0; i < 13; i++) {
      const a = rng.range(0, Math.PI * 2);
      const radius = 35 + rng.next() * 24;
      const s = 0.7 + rng.next() * 1.8;
      glints.push({
        x: Math.cos(a) * radius,
        y: 3 + rng.next() * 17,
        z: Math.sin(a) * radius,
        sx: s * 0.55,
        sy: s * 1.6,
        sz: s * 0.55,
        rx: rng.range(0, 3),
        ry: rng.range(0, 3),
        rz: rng.range(0, 3),
      });
    }
    this.addInstances(new THREE.OctahedronGeometry(1, 0), mats.accentGlow, glints, shardGroup);
    this.addDrifter(shardGroup, { bob: 0.25, bobSpeed: 0.08, rotY: 0.007 * drift, phase: 0.4 });

    // splinter spires beyond the shard belt
    const spires: TransformItem[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + rng.range(-0.15, 0.15);
      if (!this.isClearOfPortals(a, 0.2)) continue;
      const radius = 34 + rng.next() * 11;
      const h = (7 + rng.next() * 12) * (0.7 + density * 0.3);
      const r = 1 + rng.next() * 1.3;
      spires.push({
        x: Math.cos(a) * radius,
        y: -8 + h / 2,
        z: Math.sin(a) * radius,
        sx: r,
        sy: h,
        sz: r,
        rz: rng.range(-0.12, 0.12),
        ry: rng.range(0, 3),
      });
    }
    this.addInstances(new THREE.ConeGeometry(1, 1, 5), mats.dark, spires);

    // leviathan shard
    const levi = new THREE.Group();
    levi.position.set(17, 17, -55);
    const body = new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), mats.rock);
    body.scale.set(8, 16, 8);
    body.rotation.set(0.3, 0.4, 0.35);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.OctahedronGeometry(1, 0)), mats.lineAccent);
    edges.scale.copy(body.scale).multiplyScalar(1.015);
    edges.rotation.copy(body.rotation);
    levi.add(body, edges);
    this.root.add(levi);
    this.addDrifter(levi, { bob: 0.8, bobSpeed: 0.13, rotY: 0.018 * drift, phase: 1.1 });
  }

  private buildLatticeKit(): void {
    const rng = this.rng;
    const mats = this.mats;
    const density = this.config.structureDensity;
    const drift = this.config.driftSpeed;
    const beams: TransformItem[] = [];
    const glows: TransformItem[] = [];
    const towers = Math.round(8 + density * 3);
    for (let i = 0; i < towers; i++) {
      const a = (i / towers) * Math.PI * 2 + rng.range(-0.16, 0.16);
      if (!this.isClearOfPortals(a, 0.24)) continue;
      const radius = 34 + rng.next() * 7;
      const cx = Math.cos(a) * radius;
      const cz = Math.sin(a) * radius;
      const baseY = -6 - rng.range(0, 3);
      const w = 4 + rng.next() * 2.4;
      const d = 4 + rng.next() * 2.4;
      const h = (9 + rng.next() * 12) * (0.7 + density * 0.3);
      const ry = rng.range(-0.6, 0.6);
      const cos = Math.cos(ry);
      const sin = Math.sin(ry);
      const thick = 0.28;
      const local = (lx: number, lz: number): [number, number] => [cx + lx * cos + lz * sin, cz - lx * sin + lz * cos];
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const [x, z] = local((sx * w) / 2, (sz * d) / 2);
          beams.push({ x, y: baseY + h / 2, z, sx: thick, sy: h, sz: thick, ry });
        }
      }
      for (const level of [0.24, 0.52, 0.82, 1]) {
        const y = baseY + h * level;
        for (const sz of [-1, 1]) {
          const [x, z] = local(0, (sz * d) / 2);
          beams.push({ x, y, z, sx: w + thick, sy: 0.2, sz: 0.2, ry });
        }
        for (const sx of [-1, 1]) {
          const [x, z] = local((sx * w) / 2, 0);
          beams.push({ x, y, z, sx: 0.2, sy: 0.2, sz: d + thick, ry });
        }
      }
      for (const level of [0.36, 0.66, 0.93]) {
        const [x, z] = local(0, -d * 0.42);
        glows.push({ x, y: baseY + h * level, z, sx: w * 0.72, sy: 0.07, sz: 0.07, ry });
      }
    }
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.far, beams);
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.accentGlow, glows);

    // suspended nested frames
    const outer = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(12, 12, 12)), mats.lineAccent);
    const inner = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(7.6, 0)), mats.lineSecondary);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(9.4, 0.035, 6, 96), mats.secondaryGlow);
    halo.rotation.x = 1.1;
    const holder = new THREE.Group();
    holder.position.set(0, 29, -24);
    holder.add(outer, inner, halo);
    this.root.add(holder);
    this.updaters.push((time, dt) => {
      holder.position.y = 29 + Math.sin(time * 0.22) * 0.6;
      outer.rotation.y += dt * 0.12 * drift;
      outer.rotation.x = Math.sin(time * 0.18) * 0.3;
      inner.rotation.y -= dt * 0.2 * drift;
      inner.rotation.z = time * 0.1;
      halo.rotation.z += dt * 0.08;
    });

    // far floating lattice cells
    const cells: TransformItem[] = [];
    for (let i = 0; i < 30; i++) {
      const a = rng.range(0, Math.PI * 2);
      const radius = 48 + rng.next() * 34;
      cells.push({
        x: Math.cos(a) * radius,
        y: 5 + rng.next() * 30,
        z: Math.sin(a) * radius,
        sx: 0.25 + rng.next() * 0.4,
        sy: 2.5 + rng.next() * 5.5,
        sz: 0.25 + rng.next() * 0.4,
        ry: rng.range(0, 2),
        rz: rng.range(-0.5, 0.5),
      });
    }
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.accentDim, cells);
  }

  private buildFractureKit(): void {
    const rng = this.rng;
    const mats = this.mats;
    const density = this.config.structureDensity;
    const drift = this.config.driftSpeed;

    // colossal broken arch
    const arch = new THREE.Group();
    arch.position.set(0, 14, -50);
    arch.rotation.set(0.06, 0.05, 0.58);
    const archBody = new THREE.Mesh(new THREE.TorusGeometry(23, 1.7, 10, 96, 4.15), mats.far);
    const archAccent = new THREE.Mesh(new THREE.TorusGeometry(23, 0.085, 6, 96, 4.15), mats.accentGlow);
    archAccent.position.z = 1.25;
    const archAccent2 = new THREE.Mesh(new THREE.TorusGeometry(23, 0.05, 6, 96, 4.15), mats.secondaryGlow);
    archAccent2.position.z = -1.25;
    arch.add(archBody, archAccent, archAccent2);
    this.root.add(arch);
    this.updaters.push((time) => {
      arch.position.y = 14 + Math.sin(time * 0.11) * 0.5;
      arch.rotation.z = 0.58 + Math.sin(time * 0.05) * 0.035 * drift;
    });

    // fractured second ring
    const farRing = new THREE.Group();
    farRing.position.set(30, 9, -56);
    farRing.rotation.set(1.25, 0.9, -0.4);
    farRing.add(new THREE.Mesh(new THREE.TorusGeometry(12, 0.8, 8, 72, 3.0), mats.far));
    const farRingAccent = new THREE.Mesh(new THREE.TorusGeometry(12, 0.06, 6, 72, 3.0), mats.secondaryGlow);
    farRingAccent.position.z = 0.62;
    farRing.add(farRingAccent);
    this.root.add(farRing);
    this.addDrifter(farRing, { bob: 0.45, bobSpeed: 0.16, rotY: 0.016 * drift, phase: 2.0 });

    // pylon forest
    const pylons: TransformItem[] = [];
    const count = Math.round(13 + density * 5);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng.range(-0.12, 0.12);
      if (!this.isClearOfPortals(a, 0.22)) continue;
      const radius = 33 + rng.next() * 11;
      const h = (7 + rng.next() * 12) * (0.7 + density * 0.3);
      const r = 0.9 + rng.next() * 0.9;
      pylons.push({
        x: Math.cos(a) * radius,
        y: -9 + h / 2,
        z: Math.sin(a) * radius,
        sx: r,
        sy: h,
        sz: r,
        rz: rng.range(-0.08, 0.08),
        ry: rng.range(0, 3),
      });
    }
    this.addInstances(new THREE.ConeGeometry(1, 1, 5), mats.dark, pylons);

    // floating broken plates
    const plateGroup = new THREE.Group();
    this.root.add(plateGroup);
    const plates: TransformItem[] = [];
    for (let i = 0; i < 16; i++) {
      const a = rng.range(0, Math.PI * 2);
      const radius = 36 + rng.next() * 32;
      const s = 1.2 + rng.next() * 2.8;
      plates.push({
        x: Math.cos(a) * radius,
        y: rng.next() * 23 - 2,
        z: Math.sin(a) * radius,
        sx: s * 2.2,
        sy: s * 0.32,
        sz: s * 1.2,
        rx: rng.range(-0.6, 0.6),
        ry: rng.range(0, 6.28),
        rz: rng.range(-0.6, 0.6),
      });
    }
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.far, plates, plateGroup);
    this.addDrifter(plateGroup, { bob: 0.3, bobSpeed: 0.1, rotY: -0.006 * drift, phase: 0.8 });
  }

  // ------------------------------------------------------------------ signatures

  private buildSignature(): void {
    const def = this.def;
    const mats = this.mats;
    const rng = this.rng;
    const drift = this.config.driftSpeed;

    if (def.id === 0) {
      // Outer Gyre: three vast, slow rings around Threshold
      const gyre = new THREE.Group();
      gyre.position.set(0, 9, 0);
      const r1 = new THREE.Mesh(new THREE.TorusGeometry(56, 0.11, 6, 160), mats.accentDim);
      r1.rotation.set(1.12, 0.2, 0);
      const r2 = new THREE.Mesh(new THREE.TorusGeometry(64, 0.08, 6, 160), mats.lineSecondary ? mats.inlaySecondary : mats.inlaySecondary);
      r2.rotation.set(1.35, 0.6, 0.2);
      r2.scale.setScalar(1.0);
      const r3 = new THREE.Mesh(new THREE.TorusGeometry(49, 0.07, 6, 140), mats.inlaySecondary);
      r3.rotation.set(0.92, -0.35, 0.55);
      // use line-like Tubs for the secondary rings so they read as fine instrument lines
      r2.material = mats.accentDim;
      gyre.add(r1, r2, r3);
      this.root.add(gyre);
      this.updaters.push((time, dt) => {
        gyre.rotation.y += dt * 0.006 * drift;
        gyre.rotation.z = Math.sin(time * 0.035) * 0.045;
      });
      return;
    }

    if (def.id === 1) {
      // Ember Fins: leaning basalt blades clustered behind the reliquary
      const fins: TransformItem[] = [];
      const seams: TransformItem[] = [];
      for (let i = 0; i < 8; i++) {
        const a = (78 + i * 6.2 + rng.range(-2, 2)) * (Math.PI / 180);
        const radius = 34 + rng.next() * 6;
        const h = 9 + rng.next() * 9;
        const w = 2.2 + rng.next() * 1.8;
        const x = Math.cos(a) * radius;
        const z = Math.sin(a) * radius;
        const ry = Math.PI / 2 - a + rng.range(-0.15, 0.15);
        const rz = rng.range(0.02, 0.14) * (i % 2 === 0 ? 1 : -1);
        fins.push({ x, y: -6 + h / 2, z, sx: w, sy: h, sz: 0.65 + rng.next() * 0.3, ry, rz });
        seams.push({ x, y: -6 + h * 0.55, z, sx: w * 0.065, sy: h * 0.62, sz: 0.85 + 0.2, ry, rz });
      }
      this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.dark, fins);
      this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.accentGlow, seams);
      return;
    }

    if (def.id === 2) {
      // The Fold Halo: nested wire polyhedra suspended above the Lattice
      const halo = new THREE.Group();
      halo.position.set(-2, 32, -24);
      const outer = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(13, 0)), mats.lineAccent);
      const mid = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.OctahedronGeometry(8.2, 0)), mats.lineSecondary);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(15.5, 0.045, 6, 128), mats.accentDim);
      ring.rotation.x = 1.2;
      const ring2 = new THREE.Mesh(new THREE.TorusGeometry(11.2, 0.035, 6, 100), mats.secondaryGlow);
      ring2.rotation.x = 0.4;
      halo.add(outer, mid, ring, ring2);
      this.root.add(halo);
      this.updaters.push((time, dt) => {
        halo.position.y = 32 + Math.sin(time * 0.17) * 0.7;
        outer.rotation.y += dt * 0.075 * drift;
        outer.rotation.z = Math.sin(time * 0.1) * 0.2;
        mid.rotation.y -= dt * 0.13 * drift;
        mid.rotation.x = time * 0.06;
        ring.rotation.z += dt * 0.05;
        ring2.rotation.y += dt * 0.09;
      });
      const pillars: TransformItem[] = [];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.35;
        if (!this.isClearOfPortals(a, 0.26)) continue;
        const h = 10 + rng.next() * 7;
        pillars.push({
          x: Math.cos(a) * 41,
          y: -8 + h / 2,
          z: Math.sin(a) * 41,
          sx: 0.24,
          sy: h,
          sz: 0.24,
        });
      }
      this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.accentGlow, pillars);
      return;
    }

    // Cyan Fold: the Frozen Choir, a fractured colonnade of pale crystal slabs
    const choir = new THREE.Group();
    choir.position.set(0, 0, -45);
    this.root.add(choir);
    const xs = [-22, -16.2, -10.8, -5.6, 5.6, 10.8, 16.2, 22];
    const slabs: TransformItem[] = [];
    const seams: TransformItem[] = [];
    xs.forEach((x, i) => {
      const h = 24 + ((i * 5) % 11) + rng.next() * 3;
      const w = 1.8 + rng.next() * 0.9;
      const baseY = -8 + rng.next() * 2;
      const z = rng.range(-3, 3);
      const rz = (i < 4 ? 1 : -1) * (0.015 + (Math.abs(i - 3.5) / 3.5) * 0.04);
      slabs.push({ x, y: baseY + h / 2, z, sx: w, sy: h, sz: 0.5, ry: 0.04 * (i - 3.5), rz });
      seams.push({ x, y: baseY + h * 0.52, z: z + 0.3, sx: w * 0.2, sy: h * 0.7, sz: 0.08, ry: 0.04 * (i - 3.5), rz });
    });
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.pale, slabs, choir);
    this.addInstances(new THREE.BoxGeometry(1, 1, 1), mats.secondaryGlow, seams, choir);
    this.updaters.push((time) => {
      choir.position.y = Math.sin(time * 0.12) * 0.25;
    });
  }

  // ------------------------------------------------------------------ gameplay objects

  private buildGameplayObjects(): void {
    const def = this.def;
    const rng = this.rng;
    const config = this.config;

    // --- dynamic matter clusters ---
    const clusterAngles = [22, 142, 218, 308].map((d) => (d * Math.PI) / 180);
    const clusterRadii = [11.8, 15.5, 19.5, 13.6];
    const matterCount = Math.max(7, Math.min(24, Math.round((11 + rng.next() * 4) * config.matterDensity)));
    for (let i = 0; i < matterCount; i++) {
      const cluster = i % 4;
      const k = Math.floor(i / 4);
      const a = clusterAngles[cluster] + rng.range(-0.16, 0.16) + k * 0.07;
      const r = clusterRadii[cluster] + (k - 0.5) * 1.5 + rng.range(-0.7, 0.7);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = 3.3 + k * 1.05 + rng.range(-0.35, 0.55);
      this.matterSpecs.push({
        id: `m:${def.id}:${i}`,
        kind: (i + cluster) % 3,
        x,
        y,
        z,
        scale: 0.84 + rng.next() * 0.3,
        mass: 0.82 + rng.next() * 0.35,
        resonant: false,
      });
    }
    // a small anchor cluster near each satellite portal
    for (const portal of def.portals) {
      for (let k = 0; k < 2; k++) {
        const a = portal.angle + (k === 0 ? 0.28 : -0.3);
        const r = SATELLITE_ORBIT - 2.6;
        this.matterSpecs.push({
          id: `m:${def.id}:s${portal.to}:${k}`,
          kind: (k + portal.to) % 3,
          x: Math.cos(a) * r,
          y: 2.7 + k * 1.3,
          z: Math.sin(a) * r,
          scale: 0.86 + rng.next() * 0.22,
          mass: 0.9 + rng.next() * 0.2,
          resonant: false,
        });
      }
    }

    // --- resonance motes ---
    const moteCount = Math.max(14, Math.min(48, Math.round((24 + rng.next() * 4) * config.matterDensity)));
    let placed = 0;
    let guard = 0;
    while (placed < moteCount && guard < 500) {
      guard++;
      const a = rng.range(0, Math.PI * 2);
      const r = 4.6 + rng.next() * 21;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.hypot(x, z + 10) < 3.6) continue; // core
      if (Math.hypot(x, z - 10) < 2.0) continue; // spawn
      if (Math.hypot(x, z - LANDMARK_Z) < 3.0) continue; // landmark pedestal
      let tooClose = false;
      for (const ms of this.matterSpecs) {
        if (Math.hypot(ms.x - x, ms.z - z) < 1.15 && Math.abs(ms.y - (2.2 + r * 0.1)) < 1.2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      this.moteSpecs.push({
        id: `mote:${def.id}:${placed}`,
        x,
        y: 1.7 + rng.next() * 5.6,
        z,
      });
      placed++;
    }
    // satellite motes, one pair per gate
    let satIdx = 0;
    for (const portal of def.portals) {
      for (let k = 0; k < 2; k++) {
        const a = portal.angle + (k === 0 ? 0.42 : -0.42);
        const r = SATELLITE_ORBIT - 3.6;
        this.moteSpecs.push({
          id: `mote:${def.id}:s${satIdx++}`,
          x: Math.cos(a) * r,
          y: 2.3 + k * 1.1,
          z: Math.sin(a) * r,
        });
      }
    }

    // --- anomalies ---
    const anomalyCount = anomalyCountFor(def, config);
    const placedAnomalies: Array<{ x: number; y: number; z: number }> = [];
    let attempts = 0;
    while (this.anomalies.length < anomalyCount && attempts < 240) {
      attempts++;
      const a = rng.range(0, Math.PI * 2);
      const r = 15.5 + rng.next() * 9.2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = 2.7 + rng.next() * 2.1;
      if (Math.hypot(x, z - 10) < 6.5) continue;
      if (Math.hypot(x, z - LANDMARK_Z) < 5.0) continue;
      if (Math.hypot(x, z + 10) < 5.2) continue;
      let clash = false;
      for (const p of placedAnomalies) {
        if (Math.hypot(p.x - x, p.z - z) < 5.4) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      for (const ms of this.matterSpecs) {
        if (Math.hypot(ms.x - x, ms.z - z) < 1.7) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      placedAnomalies.push({ x, y, z });
      const index = this.anomalies.length;
      this.anomalies.push({
        id: `anomaly:${def.id}:${index}`,
        index,
        kind: 'anomaly',
        hidden: index % 2 === 1,
        position: new THREE.Vector3(x, y, z),
        rotationY: rng.range(0, Math.PI * 2),
        dimension: def.id,
      });
    }

    if (def.id !== 0) {
      this.landmark = {
        id: `landmark:${def.id}`,
        index: -1,
        kind: 'landmark',
        hidden: false,
        position: new THREE.Vector3(0, 3.25, LANDMARK_Z),
        rotationY: 0,
        dimension: def.id,
      };
    }
  }
}
