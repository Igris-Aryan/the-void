import * as THREE from 'three';
import type { EventSystem, GameEvents } from '../core/EventSystem';
import type { DimensionDef, PortalDef } from '../world/DimensionConfigs';
import type { PortalSpot } from '../world/UniverseGenerator';
import type { PlayerInteraction } from '../player/PlayerInteraction';

const CHARGE_TIME = 0.95;
const PORTAL_ACCENT_WHITE = new THREE.Color(0xffffff);

const DISC_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DISC_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uCharge;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv - 0.5;
    float r = length(p) * 2.0;
    float ang = atan(p.y, p.x);
    float swirl = sin(ang * 3.0 + r * 8.0 - uTime * (1.4 + uCharge * 5.0));
    float swirl2 = sin(ang * 5.0 - r * 12.0 + uTime * (0.8 + uCharge * 3.0));
    float n = swirl * 0.5 + swirl2 * 0.5;
    float rim = smoothstep(0.35, 1.0, r);
    float edge = 1.0 - smoothstep(0.9, 1.0, r);
    float spokes = pow(max(0.0, sin(ang * 6.0 + uTime * 0.35 + r * 4.0)), 6.0) * rim;
    vec3 col = mix(uColorA, uColorB, swirl2 * 0.5 + 0.5) * (0.34 + rim * 1.3 + spokes * 1.1);
    col += uColorB * smoothstep(0.5, 0.0, r) * (0.55 + uCharge * 0.8);
    float alpha = edge * (0.34 + rim * 0.3 + max(0.0, n) * 0.18 + uCharge * 0.2);
    gl_FragColor = vec4(col * (1.25 + uCharge * 0.8), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface GateRuntime {
  def: PortalDef;
  group: THREE.Group;
  discMat: THREE.ShaderMaterial;
  glowMat: THREE.MeshBasicMaterial;
  darkMat: THREE.MeshStandardMaterial;
  frameMat: THREE.MeshStandardMaterial;
  light: THREE.PointLight;
  spin: THREE.Group;
  hit: THREE.Mesh;
  geometries: THREE.BufferGeometry[];
  hitMat: THREE.MeshBasicMaterial;
}

/**
 * Rift gates: animated shaders, real charging, and teleport callbacks. Gates
 * live on satellite plazas; one gate per portal definition of the dimension.
 */
export class PortalSystem {
  readonly group = new THREE.Group();
  busy = false;
  label = '';
  progress = 0;
  cooldown = 0;
  private gates: GateRuntime[] = [];
  private charging = false;
  private charge = 0;
  private targetDim = 0;
  private emittedStep = -1;
  private onTeleport: (to: number) => void = () => {};
  private def: DimensionDef | null = null;

  constructor(
    private readonly interaction: PlayerInteraction,
    private readonly events: EventSystem<GameEvents>,
  ) {
    this.group.name = 'portal-system';
  }

  setTeleportHandler(handler: (to: number) => void): void {
    this.onTeleport = handler;
  }

  build(root: THREE.Object3D, def: DimensionDef, spots: Map<number, PortalSpot>): void {
    this.clear();
    this.def = def;
    this.busy = false;
    this.charging = false;
    this.charge = 0;
    this.progress = 0;
    this.cooldown = 0.9;
    this.label = '';
    root.add(this.group);

    const accent = new THREE.Color(def.accent);
    const accentCol = accent.clone().lerp(PORTAL_ACCENT_WHITE, 0.25).multiplyScalar(2.3);
    const secondaryCol = new THREE.Color(def.secondary).lerp(PORTAL_ACCENT_WHITE, 0.15).multiplyScalar(1.9);

    for (const portalDef of def.portals) {
      const spot = spots.get(portalDef.to);
      if (!spot) continue;
      const group = new THREE.Group();
      group.position.copy(spot.position);
      group.rotation.y = spot.rotationY;

      const geometries: THREE.BufferGeometry[] = [];
      const g = <T extends THREE.BufferGeometry>(geo: T): T => {
        geometries.push(geo);
        return geo;
      };

      const frameMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(def.platformColor).multiplyScalar(0.8),
        roughness: 0.3,
        metalness: 0.9,
      });
      const darkMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(def.platformColor).multiplyScalar(0.55),
        roughness: 0.5,
        metalness: 0.7,
      });
      const glowMat = new THREE.MeshBasicMaterial({ color: accentCol });
      const secondaryMat = new THREE.MeshBasicMaterial({ color: secondaryCol, transparent: true, opacity: 0.85 });
      const discMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uCharge: { value: 0 },
          uColorA: { value: accent.clone().multiplyScalar(0.95) },
          uColorB: { value: new THREE.Color(def.secondary).multiplyScalar(1.15) },
        },
        vertexShader: DISC_VERTEX,
        fragmentShader: DISC_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });

      // base under the gate (group local y=0 is portal centre at world y 2.15)
      const base = new THREE.Mesh(g(new THREE.BoxGeometry(4.3, 0.3, 1.7)), darkMat);
      base.position.set(0, -2.0, 0);
      base.receiveShadow = true;
      base.castShadow = true;
      group.add(base);
      const baseStrip = new THREE.Mesh(g(new THREE.BoxGeometry(3.1, 0.035, 0.08)), glowMat);
      baseStrip.position.set(0, -1.825, 0.86);
      group.add(baseStrip);
      const step = new THREE.Mesh(g(new THREE.BoxGeometry(3.4, 0.14, 1.2)), frameMat);
      step.position.set(0, -1.86, 0.5);
      group.add(step);

      // arch frame
      const outer = new THREE.Mesh(g(new THREE.TorusGeometry(1.95, 0.21, 10, 64)), frameMat);
      outer.castShadow = true;
      const outerClamp = new THREE.Mesh(g(new THREE.TorusGeometry(2.14, 0.065, 6, 64)), darkMat);
      const inner = new THREE.Mesh(g(new THREE.TorusGeometry(1.7, 0.05, 8, 72)), glowMat);
      const disc = new THREE.Mesh(g(new THREE.CircleGeometry(1.67, 56)), discMat);
      disc.renderOrder = 3;
      group.add(outer, outerClamp, inner, disc);

      const spin = new THREE.Group();
      for (let k = 0; k < 3; k++) {
        const arc = new THREE.Mesh(g(new THREE.TorusGeometry(2.42, 0.035, 6, 32, 0.68)), k === 1 ? secondaryMat : glowMat);
        arc.rotation.z = k * 2.1 + 0.2;
        spin.add(arc);
      }
      group.add(spin);

      // supports angled into the base
      for (const sx of [-1, 1]) {
        const strut = new THREE.Mesh(g(new THREE.BoxGeometry(0.16, 1.25, 0.2)), frameMat);
        strut.position.set(sx * 1.42, -1.42, 0);
        strut.rotation.z = sx * 0.62;
        group.add(strut);
      }

      const light = new THREE.PointLight(def.accent, 26, 16, 2);
      light.position.set(0, 0, 1.1);
      group.add(light);

      const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
      const hit = new THREE.Mesh(g(new THREE.SphereGeometry(2.35, 12, 8)), hitMat);
      group.add(hit);

      this.group.add(group);
      const runtime: GateRuntime = {
        def: portalDef,
        group,
        discMat,
        glowMat,
        darkMat,
        frameMat,
        light,
        spin,
        hit,
        geometries,
        hitMat,
      };
      this.gates.push(runtime);
      this.interaction.add({
        id: `portal:${def.id}:${portalDef.to}`,
        mesh: hit,
        hitRadius: 2.35,
        verb: 'ENTER',
        label: `${portalDef.code} — ${portalDef.name.toUpperCase()}`,
        range: 5.4,
        enabled: () => !this.busy && this.cooldown <= 0,
        onInteract: () => this.activate(portalDef),
      });
    }
  }

  private activate(portalDef: PortalDef): void {
    if (this.busy || this.cooldown > 0) return;
    this.charging = true;
    this.busy = true;
    this.charge = 0;
    this.progress = 0;
    this.emittedStep = -1;
    this.targetDim = portalDef.to;
    this.label = `STABILIZING ${portalDef.code}`;
    this.events.emit('sfx', { name: 'portalCharge' });
    this.events.emit('portal:progress', { progress: 0, label: this.label, active: true });
  }

  /** Cancel a charge in progress (for example when the player pauses). */
  cancelCharge(): void {
    if (!this.charging) return;
    this.charging = false;
    this.busy = false;
    this.charge = 0;
    this.progress = 0;
    this.events.emit('portal:progress', { progress: 0, label: '', active: false });
  }

  update(dt: number, time: number): void {
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    const pulse = 1 + Math.sin(time * 2.1) * 0.08;
    for (let i = 0; i < this.gates.length; i++) {
      const gate = this.gates[i];
      gate.discMat.uniforms.uTime.value = time;
      gate.spin.rotation.z = time * 0.32 + i;
      gate.spin.rotation.x = Math.sin(time * 0.4 + i) * 0.12;
      gate.light.intensity = (24 + Math.sin(time * 1.7 + i * 1.3) * 6) * pulse;
      gate.darkMat.opacity = 1;
    }

    if (this.charging) {
      this.charge += dt;
      const p = Math.min(1, this.charge / CHARGE_TIME);
      this.progress = p;
      // brighten the gate we are leaving through
      for (const gate of this.gates) {
        gate.discMat.uniforms.uCharge.value = gate.def.to === this.targetDim ? p : 0;
      }
      const step = Math.floor(p * 25);
      if (step !== this.emittedStep) {
        this.emittedStep = step;
        this.events.emit('portal:progress', { progress: p, label: this.label, active: true });
      }
      if (p >= 1) {
        this.charging = false;
        this.busy = false;
        this.cooldown = 1.5;
        this.progress = 0;
        this.events.emit('portal:progress', { progress: 0, label: '', active: false });
        this.events.emit('sfx', { name: 'portalEnter' });
        this.onTeleport(this.targetDim);
      }
    } else {
      for (const gate of this.gates) gate.discMat.uniforms.uCharge.value = 0;
    }
  }

  clear(): void {
    for (const gate of this.gates) {
      this.interaction.remove(`portal:${this.def?.id ?? 0}:${gate.def.to}`);
      for (const geo of gate.geometries) geo.dispose();
      gate.frameMat.dispose();
      gate.darkMat.dispose();
      gate.glowMat.dispose();
      gate.discMat.dispose();
      gate.hitMat.dispose();
      // other materials in the group (secondaryMat) are disposed by traversal below
    }
    // dispose any material that was not explicitly held above
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const material = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
      if (Array.isArray(material)) material.forEach((m) => m.dispose());
      else if (material) material.dispose();
    });
    this.gates = [];
    this.group.removeFromParent();
    this.group.clear();
    this.charging = false;
    this.busy = false;
    this.cooldown = 0;
    this.label = '';
    this.progress = 0;
    this.def = null;
  }
}
