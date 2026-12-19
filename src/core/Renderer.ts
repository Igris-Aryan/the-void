import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import type { QualityLevel, QualitySetting } from './GameState';

export interface QualityProfile {
  pixelRatioCap: number;
  bloom: boolean;
  ssao: boolean;
  shadows: boolean;
  shadowMapSize: number;
  msaa: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
}

export const QUALITY_PROFILES: Record<QualityLevel, QualityProfile> = {
  low: {
    pixelRatioCap: 0.85,
    bloom: false,
    ssao: false,
    shadows: false,
    shadowMapSize: 512,
    msaa: 0,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1,
  },
  medium: {
    pixelRatioCap: 1,
    bloom: true,
    ssao: false,
    shadows: true,
    shadowMapSize: 1024,
    msaa: 0,
    bloomStrength: 0.45,
    bloomRadius: 0.55,
    bloomThreshold: 0.8,
  },
  high: {
    pixelRatioCap: 1.5,
    bloom: true,
    ssao: true,
    shadows: true,
    shadowMapSize: 2048,
    msaa: 0,
    bloomStrength: 0.55,
    bloomRadius: 0.6,
    bloomThreshold: 0.78,
  },
  ultra: {
    pixelRatioCap: 2,
    bloom: true,
    ssao: true,
    shadows: true,
    shadowMapSize: 2048,
    msaa: 4,
    bloomStrength: 0.62,
    bloomRadius: 0.65,
    bloomThreshold: 0.75,
  },
};

export function detectDeviceQuality(): QualityLevel {
  if (typeof navigator === 'undefined') return 'medium';
  const nav = navigator as Navigator & { deviceMemory?: number };
  const ua = navigator.userAgent || '';
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const cores = navigator.hardwareConcurrency || 4;
  const memory = nav.deviceMemory ?? 4;
  if (mobile || cores <= 4) return 'low';
  if (cores >= 12 && memory >= 8) return 'high';
  if (cores >= 8 && memory >= 8) return 'high';
  return 'medium';
}

export function resolveQuality(setting: QualitySetting, deviceDefault: QualityLevel): QualityLevel {
  return setting === 'auto' ? deviceDefault : setting;
}

/**
 * Owns the WebGL renderer and the optional post-processing chain
 * (SSAO -> restrained bloom -> output). Low quality renders directly.
 */
export class Renderer {
  readonly webgl: THREE.WebGLRenderer;
  profile: QualityProfile;
  quality: QualityLevel;
  usingPost: boolean;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private ssaoPass: SSAOPass | null = null;
  private renderPass: RenderPass | null = null;
  private outputPass: OutputPass | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.Camera | null = null;
  private width = 1;
  private height = 1;
  private adaptiveScale = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    quality: QualityLevel,
  ) {
    this.quality = quality;
    this.profile = QUALITY_PROFILES[quality];
    this.webgl = new THREE.WebGLRenderer({
      canvas,
      antialias: quality !== 'low',
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 1.08;
    this.webgl.shadowMap.enabled = this.profile.shadows;
    this.webgl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.webgl.setClearColor(0x030407, 1);
    this.usingPost = quality !== 'low' && this.profile.bloom;
    this.applyAdaptiveScale();
  }

  get pixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, this.profile.pixelRatioCap) * this.adaptiveScale;
  }

  get adaptiveResolutionScale(): number {
    return this.adaptiveScale;
  }

  attach(scene: THREE.Scene, camera: THREE.Camera): void {
    this.scene = scene;
    this.camera = camera;
    if (this.usingPost) this.rebuildPipeline();
  }

  private rebuildPipeline(): void {
    if (!this.scene || !this.camera) return;
    this.disposePipeline();
    const w = Math.max(1, this.width);
    const h = Math.max(1, this.height);
    let composer: EffectComposer;
    try {
      const target = new THREE.WebGLRenderTarget(Math.floor(w * this.pixelRatio), Math.floor(h * this.pixelRatio), {
        type: THREE.HalfFloatType,
        samples: this.profile.msaa,
      });
      composer = new EffectComposer(this.webgl, target);
    } catch {
      composer = new EffectComposer(this.webgl);
    }
    composer.setPixelRatio(this.pixelRatio);
    composer.setSize(w, h);

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);
    this.renderPass = renderPass;

    if (this.profile.ssao) {
      try {
        const ssao = new SSAOPass(this.scene, this.camera, w, h);
        ssao.kernelRadius = 6;
        ssao.minDistance = 0.0015;
        ssao.maxDistance = 0.09;
        composer.addPass(ssao);
        this.ssaoPass = ssao;
      } catch (error) {
        console.warn('[THE VOID] SSAO unavailable, continuing without it.', error);
        this.ssaoPass = null;
      }
    }

    if (this.profile.bloom) {
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        this.profile.bloomStrength,
        this.profile.bloomRadius,
        this.profile.bloomThreshold,
      );
      composer.addPass(bloom);
      this.bloomPass = bloom;
    }

    const output = new OutputPass();
    composer.addPass(output);
    this.outputPass = output;
    this.composer = composer;
    this.resize();
  }

  private disposePipeline(): void {
    if (this.composer) {
      this.composer.passes.length = 0;
      this.composer.dispose();
    }
    this.composer = null;
    this.bloomPass = null;
    this.ssaoPass = null;
    this.renderPass = null;
    this.outputPass = null;
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent?.clientWidth || window.innerWidth || 1);
    const h = Math.max(1, parent?.clientHeight || window.innerHeight || 1);
    if (w === this.width && h === this.height && this.webgl.getPixelRatio() === this.pixelRatio) {
      // still refresh size in case the canvas was detached/reattached
    }
    this.width = w;
    this.height = h;
    this.webgl.setPixelRatio(this.pixelRatio);
    this.webgl.setSize(w, h, false);
    if (this.composer) {
      this.composer.setPixelRatio(this.pixelRatio);
      this.composer.setSize(w, h);
    }
    if (this.ssaoPass) this.ssaoPass.setSize(w, h);
  }

  /** Switch quality live, rebuilding the post-processing chain if needed. */
  setQuality(quality: QualityLevel): void {
    if (quality === this.quality) return;
    this.quality = quality;
    this.profile = QUALITY_PROFILES[quality];
    this.usingPost = quality !== 'low' && this.profile.bloom;
    this.webgl.shadowMap.enabled = this.profile.shadows;
    if (this.usingPost) {
      this.rebuildPipeline();
    } else {
      this.disposePipeline();
      this.resize();
    }
  }

  setAdaptiveResolutionScale(scale: number): void {
    const next = Math.max(0.55, Math.min(1, scale));
    if (Math.abs(next - this.adaptiveScale) < 0.01) return;
    this.adaptiveScale = next;
    this.applyAdaptiveScale();
  }

  resetAdaptiveResolution(): void {
    this.adaptiveScale = 1;
    this.applyAdaptiveScale();
  }

  private applyAdaptiveScale(): void {
    this.resize();
  }

  render(): void {
    if (this.composer && this.usingPost) {
      this.composer.render();
    } else {
      this.webgl.render(this.scene as THREE.Scene, this.camera as THREE.Camera);
    }
  }

  dispose(): void {
    this.disposePipeline();
    this.webgl.dispose();
  }
}
