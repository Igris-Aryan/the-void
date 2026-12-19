import * as THREE from 'three';

const BURST_CAPACITY = 1400;

export interface BurstOptions {
  speed?: number;
  life?: number;
  size?: number;
  spread?: number;
  gravity?: number;
  drag?: number;
  upward?: number;
  brightness?: number;
}

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Two GPU point clouds:
 *  - ambient dust that wraps around the camera in the vertex shader (no CPU work);
 *  - a fixed-size CPU burst pool for gameplay feedback.
 */
export class ParticleEngine {
  readonly group = new THREE.Group();
  private readonly ambient: THREE.Points;
  private readonly ambientMaterial: THREE.ShaderMaterial;
  private ambientCount = 0;
  private readonly ambientPositions: Float32Array;
  private readonly ambientSeeds: Float32Array;
  private ambientSeed = 1337;
  private readonly ambientGeometry: THREE.BufferGeometry;

  private readonly burst: THREE.Points;
  private readonly burstMaterial: THREE.ShaderMaterial;
  private readonly burstGeometry: THREE.BufferGeometry;
  private readonly pos = new Float32Array(BURST_CAPACITY * 3);
  private readonly col = new Float32Array(BURST_CAPACITY * 3);
  private readonly size = new Float32Array(BURST_CAPACITY);
  private readonly alpha = new Float32Array(BURST_CAPACITY);
  private readonly velX = new Float32Array(BURST_CAPACITY);
  private readonly velY = new Float32Array(BURST_CAPACITY);
  private readonly velZ = new Float32Array(BURST_CAPACITY);
  private readonly life = new Float32Array(BURST_CAPACITY);
  private readonly maxLife = new Float32Array(BURST_CAPACITY);
  private readonly baseSize = new Float32Array(BURST_CAPACITY);
  private readonly drag = new Float32Array(BURST_CAPACITY);
  private readonly gravity = new Float32Array(BURST_CAPACITY);
  private cursor = 0;
  private burstDirty = false;
  private hadBurstsLastFrame = false;
  private readonly colorTmp = new THREE.Color();

  constructor(pixelRatio = 1) {
    this.group.name = 'particle-engine';

    // ---- ambient dust ----
    this.ambientPositions = new Float32Array(900 * 3);
    this.ambientSeeds = new Float32Array(900);
    this.ambientGeometry = new THREE.BufferGeometry();
    this.ambientGeometry.setAttribute('position', new THREE.BufferAttribute(this.ambientPositions, 3));
    this.ambientGeometry.setAttribute('aSeed', new THREE.BufferAttribute(this.ambientSeeds, 1));
    this.ambientGeometry.setDrawRange(0, 0);
    this.ambientMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(0xcfd8ff) },
        uSize: { value: 22 },
        uPixelRatio: { value: pixelRatio },
        uDrift: { value: 1 },
        uOpacity: { value: 0.62 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uSize;
        uniform float uPixelRatio;
        uniform float uDrift;
        attribute float aSeed;
        varying float vFade;
        void main() {
          vec3 p = position;
          float s = aSeed;
          p.x += sin(uTime * 0.06 + s * 21.0 + position.y * 0.1) * 1.7 * uDrift;
          p.y += cos(uTime * 0.045 + s * 13.0 + position.x * 0.08) * 1.1 * uDrift + mod(uTime * (0.22 + s * 0.35) * uDrift, 26.0);
          p.z += sin(uTime * 0.05 + s * 17.0 + position.x * 0.07) * 1.7 * uDrift;
          vec3 halfBox = vec3(42.0, 15.0, 42.0);
          vec3 rel = mod(p - cameraPosition + halfBox, halfBox * 2.0) - halfBox;
          vec3 world = cameraPosition + rel;
          vec4 mv = viewMatrix * vec4(world, 1.0);
          float dist = length(rel);
          vFade = (1.0 - smoothstep(6.0, 46.0, dist)) * (0.35 + 0.65 * s);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uSize * (0.55 + s * 0.9) * uPixelRatio * (1.0 / max(1.0, -mv.z * 0.09));
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vFade;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float a = (1.0 - smoothstep(0.04, 0.5, d)) * vFade * uOpacity;
          gl_FragColor = vec4(uColor * a, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.ambient = new THREE.Points(this.ambientGeometry, this.ambientMaterial);
    this.ambient.frustumCulled = false;
    this.ambient.renderOrder = 2;
    this.group.add(this.ambient);

    // ---- burst pool ----
    this.burstGeometry = new THREE.BufferGeometry();
    this.burstGeometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.burstGeometry.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.burstGeometry.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.burstGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.burstGeometry.setDrawRange(0, BURST_CAPACITY);
    this.burstMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: pixelRatio },
      },
      vertexShader: /* glsl */ `
        uniform float uPixelRatio;
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uPixelRatio * (160.0 / max(1.0, -mv.z));
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float a = (1.0 - smoothstep(0.0, 0.5, d)) * vAlpha;
          gl_FragColor = vec4(vColor * a, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.burst = new THREE.Points(this.burstGeometry, this.burstMaterial);
    this.burst.frustumCulled = false;
    this.burst.renderOrder = 5;
    this.group.add(this.burst);
  }

  /** Rebuilds ambient dust for a dimension palette. */
  configureAmbient(color: number, count: number, drift: number, seed: number): void {
    const n = Math.max(0, Math.min(900, Math.floor(count)));
    this.ambientCount = n;
    this.ambientSeed = seed;
    const rng = seededRandom(seed * 7919 + 17);
    for (let i = 0; i < n; i++) {
      this.ambientPositions[i * 3] = (rng() - 0.5) * 84;
      this.ambientPositions[i * 3 + 1] = rng() * 30 - 8;
      this.ambientPositions[i * 3 + 2] = (rng() - 0.5) * 84;
      this.ambientSeeds[i] = rng();
    }
    (this.ambientGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.ambientGeometry.getAttribute('aSeed') as THREE.BufferAttribute).needsUpdate = true;
    this.ambientGeometry.setDrawRange(0, n);
    this.ambientMaterial.uniforms.uColor.value.setHex(color);
    this.ambientMaterial.uniforms.uDrift.value = drift;
    this.ambient.visible = n > 0;
  }

  setPixelRatio(ratio: number): void {
    this.ambientMaterial.uniforms.uPixelRatio.value = ratio;
    this.burstMaterial.uniforms.uPixelRatio.value = ratio;
  }

  /** Spawn a burst of particles. Only called on gameplay events. */
  spawnBurst(
    position: THREE.Vector3,
    color: number | THREE.Color,
    count: number,
    options: BurstOptions = {},
  ): void {
    const speed = options.speed ?? 4;
    const life = options.life ?? 0.9;
    const size = options.size ?? 6;
    const spread = options.spread ?? 0.25;
    const gravity = options.gravity ?? 0.6;
    const drag = options.drag ?? 1.2;
    const upward = options.upward ?? 0;
    const brightness = options.brightness ?? 1.2;
    this.colorTmp.set(color);
    const r = this.colorTmp.r;
    const g = this.colorTmp.g;
    const b = this.colorTmp.b;

    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % BURST_CAPACITY;
      const i3 = i * 3;
      this.pos[i3] = position.x + (Math.random() - 0.5) * spread;
      this.pos[i3 + 1] = position.y + (Math.random() - 0.5) * spread;
      this.pos[i3 + 2] = position.z + (Math.random() - 0.5) * spread;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const s = speed * (0.3 + Math.random() * 0.7);
      this.velX[i] = Math.sin(phi) * Math.cos(theta) * s;
      this.velY[i] = Math.cos(phi) * s + upward;
      this.velZ[i] = Math.sin(phi) * Math.sin(theta) * s;
      const bright = brightness * (0.65 + Math.random() * 0.5);
      this.col[i3] = r * bright;
      this.col[i3 + 1] = g * bright;
      this.col[i3 + 2] = b * bright;
      const l = life * (0.55 + Math.random() * 0.65);
      this.life[i] = l;
      this.maxLife[i] = l;
      this.baseSize[i] = size * (0.6 + Math.random() * 0.8);
      this.size[i] = this.baseSize[i];
      this.alpha[i] = 1;
      this.drag[i] = drag;
      this.gravity[i] = gravity;
    }
    this.burstDirty = true;
  }

  update(dt: number, time: number): void {
    this.ambientMaterial.uniforms.uTime.value = time;
    let anyAlive = false;
    for (let i = 0; i < BURST_CAPACITY; i++) {
      const l = this.life[i];
      if (l <= 0) continue;
      anyAlive = true;
      const nl = l - dt;
      this.life[i] = nl;
      const i3 = i * 3;
      if (nl <= 0) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const damping = Math.exp(-this.drag[i] * dt);
      this.velX[i] *= damping;
      this.velZ[i] *= damping;
      this.velY[i] = this.velY[i] * damping - this.gravity[i] * dt;
      this.pos[i3] += this.velX[i] * dt;
      this.pos[i3 + 1] += this.velY[i] * dt;
      this.pos[i3 + 2] += this.velZ[i] * dt;
      const k = nl / this.maxLife[i];
      this.alpha[i] = k * k * (3 - 2 * k);
      this.size[i] = this.baseSize[i] * (0.45 + 0.55 * k);
    }
    if (anyAlive || this.hadBurstsLastFrame || this.burstDirty) {
      (this.burstGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.burstGeometry.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
      (this.burstGeometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
      (this.burstGeometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    }
    this.hadBurstsLastFrame = anyAlive;
    this.burstDirty = false;
  }

  dispose(): void {
    this.ambientGeometry.dispose();
    this.ambientMaterial.dispose();
    this.burstGeometry.dispose();
    this.burstMaterial.dispose();
    this.group.removeFromParent();
  }
}
