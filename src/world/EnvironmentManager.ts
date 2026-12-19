import * as THREE from 'three';
import type { QualityLevel } from '../core/GameState';
import type { DimensionDef } from './DimensionConfigs';
import type { ParticleEngine } from '../effects/ParticleEngine';

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_Position.z = gl_Position.w; // draw at far plane
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uGlow;
  uniform float uTime;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float y = d.y;
    float horizon = pow(1.0 - clamp(abs(y) * 1.18, 0.0, 1.0), 3.4);
    float high = smoothstep(0.02, 0.8, y);
    vec3 col = mix(uHorizon * 0.72, uTop, high);
    float below = 1.0 - smoothstep(-0.55, 0.0, y);
    col = mix(col, uTop * 0.42, below);
    col += uHorizon * horizon * 0.62;
    float az = atan(d.z, d.x);
    float band = 0.55 + 0.25 * sin(az * 3.0 + uTime * 0.018) + 0.2 * sin(az * 7.0 - uTime * 0.012);
    col += uGlow * horizon * horizon * band * 0.55;
    // faint vertical veil rising from the horizon
    float veil = pow(horizon, 3.0) * smoothstep(-0.05, 0.12, y) * (0.5 + 0.5 * sin(az * 11.0 + uTime * 0.02));
    col += uGlow * veil * 0.12;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Scene-wide atmosphere: sky dome, stars, fog and the three-light rig with
 * a shadow-casting key light. Each dimension swaps the whole palette.
 */
export class EnvironmentManager {
  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly fill: THREE.DirectionalLight;
  private readonly ambient: THREE.AmbientLight;
  private readonly skyGroup = new THREE.Group();
  private skyMesh: THREE.Mesh | null = null;
  private skyMaterial: THREE.ShaderMaterial | null = null;
  private stars: THREE.Points | null = null;
  private starMaterial: THREE.PointsMaterial | null = null;
  private starGeometry: THREE.BufferGeometry | null = null;
  private def: DimensionDef | null = null;
  private quality: QualityLevel = 'medium';
  private pulse = 0;
  private starRotation = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly particles: ParticleEngine,
  ) {
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x111111, 0.6);
    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    this.fill = new THREE.DirectionalLight(0xffffff, 1.5);
    this.ambient = new THREE.AmbientLight(0xffffff, 0.2);
    this.sun.target.position.set(0, 0, -6);
    this.fill.target.position.set(0, 0, -6);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.fill, this.fill.target, this.ambient, this.skyGroup);
    this.skyGroup.name = 'environment-sky';
    this.skyGroup.renderOrder = -10;
  }

  setDimension(def: DimensionDef, quality: QualityLevel): void {
    this.def = def;
    this.quality = quality;
    this.pulse = 0;

    // fog + background
    this.scene.background = new THREE.Color(def.skyTop);
    const fog = this.scene.fog;
    if (fog instanceof THREE.FogExp2) {
      fog.color.setHex(def.fogColor);
      fog.density = def.fogDensity;
    } else {
      this.scene.fog = new THREE.FogExp2(def.fogColor, def.fogDensity);
    }

    // lights
    this.hemi.color.setHex(def.hemiSky);
    this.hemi.groundColor.setHex(def.hemiGround);
    this.hemi.intensity = def.hemiIntensity;
    this.sun.color.setHex(def.sunColor);
    this.sun.intensity = def.sunIntensity;
    this.sun.position.set(def.sunPosition[0], def.sunPosition[1], def.sunPosition[2]);
    this.fill.color.setHex(def.accent);
    this.fill.intensity = def.accentLightIntensity;
    this.fill.position.set(-def.sunPosition[0] * 0.6, 14, -def.sunPosition[2] * 0.8 - 20);
    this.ambient.color.setHex(def.hemiSky);
    this.ambient.intensity = def.ambientIntensity;
    this.configureShadows();

    // sky dome
    if (this.skyMesh) {
      this.skyGroup.remove(this.skyMesh);
      this.skyMesh.geometry.dispose();
      this.skyMaterial?.dispose();
    }
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: new THREE.Color(def.skyTop) },
        uHorizon: { value: new THREE.Color(def.skyHorizon) },
        uGlow: { value: new THREE.Color(def.skyGlow).multiplyScalar(0.55) },
        uTime: { value: 0 },
      },
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.skyMaterial = skyMat;
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(470, 32, 20), skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -10;
    this.skyGroup.add(this.skyMesh);

    this.rebuildStars(def);

    const dustFactor = quality === 'low' ? 0.45 : quality === 'medium' ? 0.72 : quality === 'ultra' ? 1.15 : 1;
    this.particles.configureAmbient(
      def.dustColor,
      Math.round(def.dustCount * dustFactor),
      def.driftFactor,
      def.id * 131 + 7,
    );
  }

  private configureShadows(): void {
    const enabled = this.quality !== 'low';
    const size = this.quality === 'ultra' ? 4096 : this.quality === 'high' ? 2048 : 1024;
    this.sun.castShadow = enabled;
    if (enabled) {
      if (this.sun.shadow.mapSize.x !== size) {
        this.sun.shadow.mapSize.set(size, size);
        if (this.sun.shadow.map) {
          this.sun.shadow.map.dispose();
          this.sun.shadow.map = null;
        }
      }
      const cam = this.sun.shadow.camera;
      cam.left = -48;
      cam.right = 48;
      cam.top = 48;
      cam.bottom = -48;
      cam.near = 1;
      cam.far = 170;
      cam.updateProjectionMatrix();
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.04;
    }
  }

  private rebuildStars(def: DimensionDef): void {
    if (this.stars) {
      this.skyGroup.remove(this.stars);
      this.starGeometry?.dispose();
      this.starMaterial?.dispose();
      this.stars = null;
    }
    const count = 1500;
    const positions = new Float32Array(count * 3);
    let seed = 0x9e3779b9 ^ (def.id * 7919 + 13);
    const rand = (): number => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return ((seed >>> 0) % 100000) / 100000;
    };
    for (let i = 0; i < count; i++) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const r = 395 + rand() * 30;
      // more stars above the horizon than below it
      const y = Math.abs(u) * 0.86 + 0.02;
      positions[i * 3] = Math.cos(theta) * s * r;
      positions[i * 3 + 1] = y * r;
      positions[i * 3 + 2] = Math.sin(theta) * s * r;
    }
    this.starGeometry = new THREE.BufferGeometry();
    this.starGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starMaterial = new THREE.PointsMaterial({
      color: def.secondary,
      size: this.quality === 'low' ? 1.4 : 1.8,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    this.stars = new THREE.Points(this.starGeometry, this.starMaterial);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -9;
    this.skyGroup.add(this.stars);
  }

  setQuality(quality: QualityLevel): void {
    this.quality = quality;
    this.configureShadows();
    if (this.def) {
      const dustFactor = quality === 'low' ? 0.45 : quality === 'medium' ? 0.72 : quality === 'ultra' ? 1.15 : 1;
      this.particles.configureAmbient(
        this.def.dustColor,
        Math.round(this.def.dustCount * dustFactor),
        this.def.driftFactor,
        this.def.id * 131 + 7,
      );
    }
  }

  /** Short accent flash used by pulses, discoveries and teleports. */
  triggerPulse(strength = 1): void {
    this.pulse = Math.min(1.6, this.pulse + strength);
  }

  update(dt: number, time: number, cameraPosition: THREE.Vector3): void {
    this.skyGroup.position.copy(cameraPosition);
    this.pulse = Math.max(0, this.pulse - dt * 1.15);
    if (this.skyMaterial) this.skyMaterial.uniforms.uTime.value = time;
    if (this.stars && this.def) {
      this.starRotation += dt * 0.0035 * this.def.driftFactor;
      this.stars.rotation.y = this.starRotation;
    }
    if (this.def) {
      this.sun.intensity = this.def.sunIntensity * (1 + Math.sin(time * 0.21) * 0.035 + this.pulse * 0.16);
      this.fill.intensity = this.def.accentLightIntensity * (1 + Math.sin(time * 0.43 + 0.7) * 0.16 + this.pulse * 0.9);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.density = this.def.fogDensity * (1 + this.pulse * 0.12);
      }
    }
  }

  /** Applies a temporary gravity-tide colour shift to the fog. */
  setTideVisual(active: boolean, tint?: number): void {
    if (!this.def) return;
    if (this.scene.fog instanceof THREE.FogExp2) {
      if (active && tint !== undefined) {
        (this.scene.fog.color as THREE.Color).setHex(tint).lerp(new THREE.Color(this.def.fogColor), 0.45);
        this.scene.fog.density = this.def.fogDensity * 1.28;
      } else {
        (this.scene.fog.color as THREE.Color).setHex(this.def.fogColor);
        this.scene.fog.density = this.def.fogDensity;
      }
    }
  }

  dispose(): void {
    if (this.skyMesh) {
      this.skyMesh.geometry.dispose();
      this.skyMaterial?.dispose();
    }
    if (this.stars) {
      this.starGeometry?.dispose();
      this.starMaterial?.dispose();
    }
    this.scene.remove(this.hemi, this.sun, this.sun.target, this.fill, this.fill.target, this.ambient, this.skyGroup);
    this.skyGroup.clear();
    this.skyMesh = null;
    this.stars = null;
    this.scene.fog = null;
  }
}
