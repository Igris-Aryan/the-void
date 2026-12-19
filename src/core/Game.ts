import * as THREE from 'three';
import {
  ABILITY_ORDER,
  ABILITY_INFO,
  AbilityManager,
  MODE_INFO,
  MODE_ORDER,
} from '../gameplay/AbilityManager';
import { ACHIEVEMENTS, ProgressionManager } from '../gameplay/ProgressionManager';
import { DiscoveryManager, type DiscoveryDef } from '../gameplay/DiscoveryManager';
import { PortalSystem } from '../gameplay/PortalSystem';
import { AudioManager } from '../audio/AudioManager';
import { ParticleEngine } from '../effects/ParticleEngine';
import { VisualEffects } from '../effects/VisualEffects';
import { MatterSystem } from '../physics/MatterSystem';
import { GravitySystem } from '../physics/GravitySystem';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { CameraController } from '../player/CameraController';
import { PlayerController } from '../player/PlayerController';
import { PlayerInteraction } from '../player/PlayerInteraction';
import { SaveManager } from '../persistence/SaveManager';
import { AnomalySystem } from '../world/AnomalySystem';
import { DIMENSIONS } from '../world/DimensionConfigs';
import { DimensionManager } from '../world/DimensionManager';
import { EnvironmentManager } from '../world/EnvironmentManager';
import type { AnomalySpec, GeneratedWorld } from '../world/UniverseGenerator';
import { DiscoveryJournal, type JournalData } from '../ui/DiscoveryJournal';
import { GameHUD } from '../ui/GameHUD';
import { MainMenu, type ActionResult, type BriefingData, type WorldInfoData } from '../ui/MainMenu';
import { Settings } from '../ui/Settings';
import { formatKey, formatPlayTime } from '../ui/dom';
import { EventSystem, type GameEvents } from './EventSystem';
import { GameLoop } from './GameLoop';
import { Renderer, detectDeviceQuality, resolveQuality } from './Renderer';
import {
  GameState,
  PRESET_DESCRIPTIONS,
  PRESET_LABELS,
  clamp,
  emptyWorldState,
  randomSeed,
  type AbilityId,
  type DimensionId,
  type GamePhase,
  type GeneratorConfig,
  type GravityMode,
  type Preferences,
  type QualityLevel,
  type SaveData,
  type WorldPreset,
} from './GameState';

const NEXT_FRAME = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, 0));
const ZERO = new THREE.Vector3(0, 0, 0);
const FAR_POINT = new THREE.Vector3(0, 900, 0);
const BACKDROP_SEED = 'THRESHOLD-0001';

/**
 * Main orchestrator. It owns the render loop, long-lived subsystems, the
 * active run (state + run-scoped managers), menus and all input routing.
 */
export class Game {
  private readonly renderer: Renderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly loop: GameLoop;
  private readonly events = new EventSystem<GameEvents>();
  private readonly audio = new AudioManager();
  private readonly saveManager = new SaveManager();
  private readonly deviceQuality: QualityLevel;
  private effectiveQuality: QualityLevel;

  private readonly physics = new PhysicsWorld();
  private readonly gravity: GravitySystem;
  private readonly particles: ParticleEngine;
  private readonly visuals = new VisualEffects();
  private readonly matter: MatterSystem;
  private readonly rig: CameraController;
  private readonly player: PlayerController;
  private readonly interaction: PlayerInteraction;
  private readonly anomalies: AnomalySystem;
  private readonly portals: PortalSystem;
  private readonly environment: EnvironmentManager;
  private readonly dimension: DimensionManager;

  private readonly hud: GameHUD;
  private readonly settings: Settings;
  private readonly journal: DiscoveryJournal;
  private readonly menu: MainMenu;

  private readonly loadingScreen: HTMLElement;
  private readonly loadingLabel: HTMLElement;
  private readonly loadingDetail: HTMLElement;
  private readonly loadingFill: HTMLElement;
  private readonly loadingPct: HTMLElement;
  private readonly veil: HTMLElement;
  private readonly veilTitle: HTMLElement;
  private readonly veilSub: HTMLElement;
  private readonly fatal: HTMLElement;

  private prefs: Preferences;
  private phase: GamePhase = 'boot';
  private state: GameState | null = null;
  private discovery: DiscoveryManager | null = null;
  private progression: ProgressionManager | null = null;
  private abilities: AbilityManager | null = null;
  private notice: string | null;
  private pointerLocked = false;
  private pointerErrorShown = false;
  private switching = false;
  private runToken = 0;
  private elapsed = 0;
  private lastWorldLoadAt = 0;
  private menuStartAngle = 0;

  // timers and throttles
  private hudAccum = 0;
  private achievementAccum = 0;
  private autosaveAccum = 0;
  private autosaveInFlight = false;
  private eventTimer = 30;
  private forcedEvent: 'tide' | 'surge' | 'drift' | null = null;
  private regenBoostTimer = 0;
  private tideVisualActive = false;
  private lastRegenEmitWhole = 0;

  // adaptive quality
  private lowFpsStreak = 0;
  private adaptiveQualityDropped = false;
  private lastAdaptiveAt = 0;

  private readonly cleanup: Array<() => void> = [];

  constructor(canvas: HTMLCanvasElement) {
    this.deviceQuality = detectDeviceQuality();
    const slotsResult = this.saveManager.loadSlots();
    const prefsResult = this.saveManager.loadPreferences();
    this.prefs = prefsResult.prefs;
    this.notice = [slotsResult.notice, prefsResult.notice].filter(Boolean).join(' ') || null;

    this.effectiveQuality = resolveQuality(this.prefs.quality, this.deviceQuality);
    this.renderer = new Renderer(canvas, this.effectiveQuality);
    this.camera = new THREE.PerspectiveCamera(this.prefs.fov, 1, 0.08, 720);
    this.renderer.attach(this.scene, this.camera);

    this.gravity = new GravitySystem(this.events);
    this.particles = new ParticleEngine(this.renderer.pixelRatio);
    this.matter = new MatterSystem(this.events);
    this.rig = new CameraController(this.camera);
    this.player = new PlayerController(this.rig, this.physics, this.gravity, this.prefs.bindings, this.events);
    this.interaction = new PlayerInteraction(this.events);
    this.anomalies = new AnomalySystem(this.interaction, this.events);
    this.portals = new PortalSystem(this.interaction, this.events);
    this.portals.setTeleportHandler((to) => {
      void this.switchDimension(to as DimensionId);
    });
    this.environment = new EnvironmentManager(this.scene, this.particles);
    this.dimension = new DimensionManager({
      scene: this.scene,
      particles: this.particles,
      physics: this.physics,
      matter: this.matter,
      anomalies: this.anomalies,
      portals: this.portals,
      environment: this.environment,
      interaction: this.interaction,
      events: this.events,
    });

    this.scene.add(this.particles.group, this.visuals.group, this.matter.group);

    // UI roots
    const must = (id: string): HTMLElement => {
      const node = document.getElementById(id);
      if (!node) throw new Error(`Missing #${id} in the document`);
      return node;
    };
    const uiRoot = must('ui-root');
    const hudRoot = must('hud');
    const menuRoot = must('menu-root');
    const toastRoot = must('toast-root');
    this.loadingScreen = must('loading-screen');
    this.loadingLabel = this.loadingScreen.querySelector('.loader-label') as HTMLElement;
    this.loadingDetail = this.loadingScreen.querySelector('.loader-detail') as HTMLElement;
    this.loadingFill = this.loadingScreen.querySelector('.loader-fill') as HTMLElement;
    this.loadingPct = this.loadingScreen.querySelector('.loader-pct') as HTMLElement;
    this.veil = must('transition-veil');
    this.veilTitle = this.veil.querySelector('.veil-title') as HTMLElement;
    this.veilSub = this.veil.querySelector('.veil-sub') as HTMLElement;
    this.fatal = must('fatal-error');

    this.hud = new GameHUD(hudRoot, toastRoot);
    this.journal = new DiscoveryJournal(uiRoot, () => this.closeJournal());
    this.settings = new Settings({
      getPrefs: () => this.prefs,
      onChange: (prefs, changed) => this.onSettingsChange(prefs, changed),
      onClose: () => this.onSettingsClose(),
      onSound: (name) => {
        this.audioGesture();
        this.audio.playSfx(name);
      },
    });
    this.menu = new MainMenu(menuRoot, {
      getSlots: () => this.saveManager.getSlots(),
      getActiveSlotId: () => this.state?.currentSlotId ?? null,
      getNotice: () => this.notice,
      getWorldInfo: () => this.getWorldInfoData(),
      getSeedDefaults: () => this.getSeedDefaults(),
      onContinue: (slotId) => this.loadFromSlot(slotId),
      onNewUniverse: (config) => this.newUniverse(config),
      onLoadSlot: (slotId) => this.loadFromSlot(slotId),
      onDeleteSlot: (slotId) => {
        if (this.state?.currentSlotId === slotId) return;
        this.saveManager.deleteSlot(slotId);
        this.menu.refresh();
      },
      onSaveToSlot: (slotId) => this.saveToSlot(slotId),
      onResume: () => this.resumeGame(),
      onExitToMain: () => this.exitToMain(),
      onOpenSettings: () => this.openSettings(),
      onRegenerate: (config) => this.regenerate(config),
      onEnterVoid: () => this.enterVoid(),
      onUiSound: (name) => {
        this.audioGesture();
        this.audio.playSfx(name);
      },
    });

    this.applyPrefsToSystems(true);
    this.wireEvents();
    this.bindDomEvents();
    this.resize();

    this.loop = new GameLoop(
      (dt, elapsed) => this.frame(dt, elapsed),
      (fps) => this.onPerformance(fps),
    );
  }

  // ------------------------------------------------------------------ lifecycle

  start(): void {
    this.loop.start();
    this.audio.setDimension('threshold');
    void this.enterMenuBackdrop();
  }

  dispose(): void {
    this.runToken++;
    this.loop.stop();
    for (const off of this.cleanup) off();
    this.cleanup.length = 0;
    this.player.dispose();
    this.settings.dispose();
    this.audio.dispose();
    this.dimension.unload();
    this.environment.dispose();
    this.particles.dispose();
    this.matter.dispose();
    this.visuals.dispose();
    this.renderer.dispose();
    this.events.clear();
  }

  // ------------------------------------------------------------------ accessors

  get currentPhase(): GamePhase {
    return this.phase;
  }

  get currentState(): GameState | null {
    return this.state;
  }

  private setPhase(next: GamePhase): void {
    if (this.phase === next) return;
    const prev = this.phase;
    this.phase = next;
    this.events.emit('phase:changed', { phase: next, prev });
  }

  private getSeedDefaults(): GeneratorConfig {
    if (this.state) return { ...this.state.config };
    return {
      seed: randomSeed(),
      preset: 'monolith' as WorldPreset,
      structureDensity: 1,
      anomalyFrequency: 1,
      driftSpeed: 1,
      matterDensity: 1,
    };
  }

  // ------------------------------------------------------------------ preferences & quality

  private applyPrefsToSystems(forceBindings = false): void {
    this.rig.setSensitivity(this.prefs.sensitivity);
    this.rig.setInvertY(this.prefs.invertY);
    this.rig.setFov(this.prefs.fov);
    this.player.setBindings(this.prefs.bindings);
    this.interaction.setKeyLabel(formatKey(this.prefs.bindings.interact));
    this.hud.setBindingLabels(this.prefs.bindings);
    this.audio.setVolumes(this.prefs.masterVolume, this.prefs.ambientVolume, this.prefs.sfxVolume, this.prefs.muted);
    if (forceBindings) this.player.clearInput();
  }

  private onSettingsChange(next: Preferences, changed: string): void {
    this.prefs = { ...next, bindings: { ...next.bindings } };
    this.audioGesture();
    this.applyPrefsToSystems(changed === 'bindings' || changed === 'all');
    this.saveManager.savePreferences(this.prefs);
    this.events.emit('prefs:changed', {});
    const nextQuality = resolveQuality(this.prefs.quality, this.deviceQuality);
    if (nextQuality !== this.effectiveQuality) {
      this.applyQuality(nextQuality);
    }
    if (this.phase === 'menu') this.menu.refresh();
  }

  private onSettingsClose(): void {
    this.settings.close();
    if (this.phase === 'menu') this.menu.refresh();
    else if (this.phase === 'briefing' || this.phase === 'paused') {
      // pause screen already sits underneath the settings sheet
    }
  }

  private openSettings(): void {
    if (this.settings.opened) return;
    this.audioGesture();
    this.settings.open();
  }

  private applyQuality(quality: QualityLevel): void {
    this.effectiveQuality = quality;
    this.renderer.setQuality(quality);
    this.environment.setQuality(quality);
    this.particles.setPixelRatio(this.renderer.pixelRatio);
    this.lowFpsStreak = 0;
    this.events.emit('quality:changed', { quality });
  }

  private onPerformance(fps: number): void {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (this.phase === 'generating' || this.phase === 'transitioning' || this.phase === 'boot') return;
    const now = performance.now();
    if (now - this.lastWorldLoadAt < 4500) return;
    if (fps >= 40) {
      this.lowFpsStreak = 0;
      return;
    }
    if (now - this.lastAdaptiveAt < 5000) return;
    this.lowFpsStreak++;
    if (this.lowFpsStreak < 2) return;
    this.lowFpsStreak = 0;
    this.lastAdaptiveAt = now;
    const scale = this.renderer.adaptiveResolutionScale;
    if (scale > 0.6) {
      this.renderer.setAdaptiveResolutionScale(scale - 0.15);
      this.particles.setPixelRatio(this.renderer.pixelRatio);
      console.info(`[THE VOID] Adaptive resolution lowered to ${Math.round(this.renderer.adaptiveResolutionScale * 100)}%.`);
    } else if (!this.adaptiveQualityDropped && (this.effectiveQuality === 'high' || this.effectiveQuality === 'ultra')) {
      this.adaptiveQualityDropped = true;
      this.applyQuality('medium');
      if (this.phase === 'playing') {
        this.hud.notify({
          kind: 'system',
          title: 'ADAPTIVE QUALITY',
          detail: 'Graphics lowered to medium to hold frame rate.',
          duration: 3600,
        });
      }
    }
  }

  // ------------------------------------------------------------------ DOM events

  private bindDomEvents(): void {
    const onKeyDown = (e: KeyboardEvent): void => this.onKeyDown(e);
    const onKeyUp = (e: KeyboardEvent): void => {
      void e;
    };
    const onMouseDown = (e: MouseEvent): void => this.onMouseDown(e);
    const onMouseUp = (e: MouseEvent): void => this.onMouseUp(e);
    const onMouseMove = (e: MouseEvent): void => this.onMouseMove(e);
    const onPointerLockChange = (): void => this.onPointerLockChange();
    const onPointerLockError = (): void => this.onPointerLockError();
    const onBlur = (): void => this.onWindowBlur();
    const onResize = (): void => this.resize();
    const onFirstGesture = (): void => this.audioGesture();
    const onContextMenu = (e: MouseEvent): void => {
      if (this.phase === 'playing') e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    document.addEventListener('pointerlockerror', onPointerLockError);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onResize);
    window.addEventListener('pointerdown', onFirstGesture, true);
    window.addEventListener('keydown', onFirstGesture, true);
    window.addEventListener('contextmenu', onContextMenu);
    void onKeyUp;
    this.cleanup.push(
      () => window.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('mousedown', onMouseDown),
      () => window.removeEventListener('mouseup', onMouseUp),
      () => window.removeEventListener('mousemove', onMouseMove),
      () => document.removeEventListener('pointerlockchange', onPointerLockChange),
      () => document.removeEventListener('pointerlockerror', onPointerLockError),
      () => window.removeEventListener('blur', onBlur),
      () => window.removeEventListener('resize', onResize),
      () => window.removeEventListener('pointerdown', onFirstGesture, true),
      () => window.removeEventListener('keydown', onFirstGesture, true),
      () => window.removeEventListener('contextmenu', onContextMenu),
    );
  }

  private resize(): void {
    this.renderer.resize();
    const parent = this.canvasParent();
    const w = Math.max(1, parent?.clientWidth || window.innerWidth || 1);
    const h = Math.max(1, parent?.clientHeight || window.innerHeight || 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.particles.setPixelRatio(this.renderer.pixelRatio);
  }

  private canvasParent(): HTMLElement | null {
    // the renderer holds the canvas; parent is #app
    return document.getElementById('app');
  }

  private audioGesture(): void {
    if (!this.audio.isInitialized) {
      this.audio.setVolumes(this.prefs.masterVolume, this.prefs.ambientVolume, this.prefs.sfxVolume, this.prefs.muted);
      this.audio.init();
    } else {
      this.audio.init();
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (this.settings.opened && this.settings.isRebinding) return;
    if (this.phase === 'journal' && this.state && e.code === this.prefs.bindings.journal && !e.repeat) {
      e.preventDefault();
      this.closeJournal();
      return;
    }
    if (e.code === 'Escape') {
      if (this.phase !== 'menu' || this.settings.opened) e.preventDefault();
      this.handleEscape();
      return;
    }
    if (this.phase !== 'playing' || !this.state) return;
    if (e.repeat) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
    const b = this.prefs.bindings;
    if (e.code === b.interact) {
      e.preventDefault();
      this.doInteract();
    } else if (e.code === b.cycleAbility) {
      this.abilities?.cycleAbility(e.shiftKey ? -1 : 1);
    } else if (e.code === b.cycleMode) {
      this.abilities?.cycleMode();
    } else if (e.code === b.forceDown) {
      this.abilities?.adjustStrength(-2);
    } else if (e.code === b.forceUp) {
      this.abilities?.adjustStrength(2);
    } else if (e.code === b.radiusDown) {
      this.abilities?.adjustRadius(-1);
    } else if (e.code === b.radiusUp) {
      this.abilities?.adjustRadius(1);
    } else if (e.code === b.journal) {
      e.preventDefault();
      this.openJournal();
    }
  }

  private onMouseDown(e: MouseEvent): void {
    if (this.phase !== 'playing' || !this.state) return;
    if (this.settings.opened) return;
    const locked = document.pointerLockElement === this.canvasEl();
    if (locked) {
      if (e.button === 0) {
        e.preventDefault();
        this.abilityPress();
      }
      return;
    }
    if (e.target === this.canvasEl()) {
      // Click on the view while the mouse is free: capture it.
      if (e.button === 0) {
        e.preventDefault();
        this.requestPointerLock();
      }
    }
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button === 0 && this.phase === 'playing') {
      this.abilities?.endUse();
    }
  }

  private onMouseMove(e: MouseEvent): void {
    if (this.phase !== 'playing' || !this.state) return;
    if (document.pointerLockElement !== this.canvasEl()) return;
    const dx = Math.max(-250, Math.min(250, e.movementX || 0));
    const dy = Math.max(-250, Math.min(250, e.movementY || 0));
    if (dx === 0 && dy === 0) return;
    this.rig.handleMouse(dx, dy);
  }

  private onPointerLockChange(): void {
    const locked = document.pointerLockElement === this.canvasEl();
    this.pointerLocked = locked;
    if (locked) {
      this.pointerErrorShown = false;
      return;
    }
    // Losing the lock during play (ESC or focus loss) pauses the simulation.
    if (this.phase === 'playing' && this.state && !this.switching) {
      this.pauseGame();
    }
  }

  private onPointerLockError(): void {
    if (this.pointerErrorShown) return;
    this.pointerErrorShown = true;
    if (this.phase === 'playing') {
      this.hud.feedback('CLICK THE VIEW TO CAPTURE THE MOUSE', false);
    }
  }

  private onWindowBlur(): void {
    if (this.phase === 'playing' && this.state && !this.switching) {
      this.pauseGame();
    }
  }

  private canvasEl(): HTMLCanvasElement {
    return document.getElementById('game-canvas') as HTMLCanvasElement;
  }

  private requestPointerLock(): void {
    if (this.phase !== 'playing') return;
    const el = this.canvasEl() as HTMLCanvasElement & { requestPointerLock?: () => Promise<void> | void };
    if (typeof el.requestPointerLock !== 'function') {
      this.onPointerLockError();
      return;
    }
    try {
      const result = el.requestPointerLock();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => this.onPointerLockError());
      }
    } catch {
      this.onPointerLockError();
    }
  }

  private handleEscape(): void {
    if (this.settings.opened) {
      if (this.settings.isRebinding) return;
      this.onSettingsClose();
      return;
    }
    switch (this.phase) {
      case 'playing':
        this.pauseGame();
        break;
      case 'paused': {
        const s = this.menu.currentScreen;
        if (s === 'save' || s === 'worldinfo') this.menu.showPause();
        else if (s === 'pause') this.resumeGame();
        break;
      }
      case 'journal':
        this.closeJournal();
        break;
      case 'menu': {
        const s = this.menu.currentScreen;
        if (s === 'genesis' || s === 'load' || s === 'credits') this.menu.showMain();
        break;
      }
      default:
        break;
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  // ------------------------------------------------------------------ events

  private wireEvents(): void {
    const on = <K extends keyof GameEvents>(event: K, handler: (payload: GameEvents[K]) => void): void => {
      this.events.on(event, handler);
    };
    on('toast', (p) => this.hud.notify(p));
    on('sfx', (p) => this.audio.playSfx(p.name, p.intensity));
    on('energy:changed', (p) => this.hud.setEnergy(p.energy, p.max, p.delta));
    on('ability:selected', () => this.refreshAbilityHud());
    on('gravity:changed', (p) => {
      this.refreshAbilityHud();
      if (p.active) this.audio.setGravityHum(true, p.mode);
    });
    on('gravity:field', (p) => {
      this.audio.setGravityHum(p.active, this.state?.gravityMode ?? 'attract');
      this.refreshAbilityHud();
    });
    on('interact:hint', (p) => this.hud.setHint(p));
    on('portal:progress', (p) => this.hud.setPortal(p.progress, p.label, p.active));
    on('progress:changed', () => this.refreshAbilityHud());
    on('ability:unlocked', () => this.audio.playSfx('unlock'));
    on('ability:feedback', (p) => this.hud.feedback(p.text, p.ok));
    on('mote:collected', (p) => this.onMoteCollected(p.gain, p.position));
    on('matter:transformed', (p) => this.onMatterTransformed(p.position));
    on('matter:destroyed', (p) => this.onMatterDestroyed(p.position));
    on('matter:forged', (p) => this.onMatterForged(p.position));
  }

  private get accent(): number {
    return DIMENSIONS[this.state?.dimension ?? 0].accent;
  }

  private onMoteCollected(gain: number, position: THREE.Vector3): void {
    if (!this.state || !this.progression) return;
    this.progression.addEnergy(gain);
    this.state.progression.stats.motesCollected++;
    this.particles.spawnBurst(position, DIMENSIONS[this.state.dimension].moteColor, 9, {
      speed: 1.25,
      life: 0.45,
      size: 4,
      gravity: 0,
    });
    this.audio.playSfx('moteCollect', 0.82 + Math.min(0.35, gain * 0.03));
  }

  private onMatterTransformed(position: THREE.Vector3): void {
    if (!this.state || !this.progression) return;
    this.progression.addEnergy(6);
    this.state.progression.stats.matterTransformed++;
    this.particles.spawnBurst(position, this.accent, 26, { speed: 3.3, life: 1.0, size: 7, upward: 0.5, brightness: 1.35 });
    this.audio.playSfx('transform');
    this.environment.triggerPulse(0.35);
    this.hud.feedback('RESONANT  +6', true);
  }

  private onMatterDestroyed(position: THREE.Vector3): void {
    if (!this.state || !this.progression) return;
    this.progression.addEnergy(4);
    this.particles.spawnBurst(position, this.accent, 42, {
      speed: 6.2,
      life: 1.15,
      size: 8,
      spread: 0.7,
      upward: 0.8,
      brightness: 1.4,
    });
    this.matter.spawnTemporary(position, 3, 5);
    this.audio.playSfx('disrupt');
    this.rig.addShake(0.022, 0.24);
    this.environment.triggerPulse(0.35);
  }

  private onMatterForged(position: THREE.Vector3): void {
    if (!this.state) return;
    this.particles.spawnBurst(position, DIMENSIONS[this.state.dimension].secondary, 24, {
      speed: 2.4,
      life: 0.85,
      size: 7,
      spread: 0.5,
      upward: 0.4,
    });
    this.environment.triggerPulse(0.18);
    this.rig.addShake(0.008, 0.14);
  }

  // ------------------------------------------------------------------ loading / veil UI

  private showLoading(label: string, detail: string, progress = 0): void {
    this.loadingLabel.textContent = label;
    this.loadingDetail.textContent = detail;
    this.setLoadingProgress(progress);
    this.loadingScreen.classList.remove('is-hidden');
  }

  private setLoadingProgress(p: number): void {
    const v = clamp(p, 0, 1);
    this.loadingFill.style.width = `${Math.round(v * 100)}%`;
    this.loadingPct.textContent = `${String(Math.round(v * 100)).padStart(2, '0')}%`;
  }

  private hideLoading(): void {
    this.loadingScreen.classList.add('is-hidden');
  }

  private showVeil(title: string, sub: string): void {
    this.veilTitle.textContent = title;
    this.veilSub.textContent = sub;
    this.veil.classList.remove('is-leaving');
    this.veil.classList.add('is-active');
  }

  private updateVeil(sub: string): void {
    this.veilSub.textContent = sub;
  }

  private hideVeil(): void {
    this.veil.classList.remove('is-active');
    this.veil.classList.add('is-leaving');
    window.setTimeout(() => {
      if (!this.veil.classList.contains('is-active')) this.veil.classList.remove('is-leaving');
    }, 760);
  }

  private showFatal(message: string): void {
    this.hud.hide();
    this.hideLoading();
    this.fatal.classList.remove('is-hidden');
    this.fatal.innerHTML = '';
    const inner = document.createElement('div');
    inner.className = 'fatal-inner';
    const eyebrow = document.createElement('span');
    eyebrow.className = 'eyebrow';
    eyebrow.textContent = 'SIMULATION HALTED';
    const title = document.createElement('h1');
    title.textContent = 'THE VOID COULD NOT OPEN';
    const body = document.createElement('p');
    body.textContent = message;
    const hint = document.createElement('p');
    hint.className = 'fatal-hint';
    hint.textContent = 'This game needs WebGL2 and hardware acceleration. Update your browser or graphics driver, then reload.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary';
    btn.textContent = 'RELOAD';
    btn.addEventListener('click', () => window.location.reload());
    inner.append(eyebrow, title, body, hint, btn);
    this.fatal.appendChild(inner);
  }

  // ------------------------------------------------------------------ menu backdrop

  private get backdropHooks() {
    return {
      isDiscovered: () => true,
      onAttune: (_spec: AnomalySpec) => undefined,
      onAttuneCore: () => undefined,
    };
  }

  private async enterMenuBackdrop(errorMessage?: string): Promise<void> {
    const token = ++this.runToken;
    this.switching = false;
    this.pointerLocked = document.pointerLockElement === this.canvasEl();
    this.state = null;
    this.discovery = null;
    this.progression = null;
    this.abilities = null;
    this.player.enabled = false;
    this.player.clearInput();
    this.menu.hide();
    this.journal.close();
    this.settings.close();
    this.hud.clearToasts();
    this.hud.hide();
    this.hideVeil();
    this.setPhase('generating');
    this.showLoading('COMPOSING THRESHOLD', 'calibrating the first constant', 0);
    try {
      const config: GeneratorConfig = {
        seed: BACKDROP_SEED,
        preset: 'monolith',
        structureDensity: 1,
        anomalyFrequency: 0.5,
        driftSpeed: 1,
        matterDensity: 1,
      };
      const def = DIMENSIONS[0];
      const build = await this.dimension.load(
        def,
        config,
        emptyWorldState(),
        this.backdropHooks,
        this.effectiveQuality,
        (p) => this.setLoadingProgress(p),
      );
      if (token !== this.runToken) return;
      this.gravity.reset();
      this.gravity.setBase(def.gravity);
      this.environment.setTideVisual(false);
      this.tideVisualActive = false;
      this.audio.setDimension(def.ambientProfile);
      this.camera.fov = 62;
      this.camera.updateProjectionMatrix();
      this.rig.syncBaseFov();
      this.menuStartAngle = 0;
      this.hideLoading();
      this.lastWorldLoadAt = performance.now();
      this.lowFpsStreak = 0;
      this.setPhase('menu');
      if (errorMessage) this.menu.showMainError(errorMessage);
      else this.menu.showMain();
      void build;
    } catch (error) {
      if (token !== this.runToken) return;
      console.error(error);
      this.hideLoading();
      this.showFatal(error instanceof Error ? error.message : 'Unknown error while composing the backdrop.');
    }
  }

  // ------------------------------------------------------------------ run creation

  private buildHooks() {
    return {
      isDiscovered: (id: string) => this.discovery?.isDiscovered(id) ?? false,
      onAttune: (spec: AnomalySpec) => {
        if (!this.discovery) return;
        if (!this.discovery.isDiscovered(spec.id)) {
          this.recordDiscovery(spec.id, spec.position);
        }
      },
      onAttuneCore: () => this.handleAttuneCore(),
    };
  }

  private bindRun(state: GameState): void {
    this.discovery = new DiscoveryManager(state);
    this.progression = new ProgressionManager(state, this.events, this.discovery);
    this.progression.initialize();
    this.abilities = new AbilityManager({
      state,
      events: this.events,
      gravity: this.gravity,
      physics: this.physics,
      matter: this.matter,
      camera: this.camera,
      rig: this.rig,
      progression: this.progression,
    });
  }

  private newUniverse(config: GeneratorConfig): ActionResult {
    const fresh = GameState.newGame(config);
    const outcome = this.saveManager.createSlot(fresh.toSaveData());
    if (!outcome.ok || !outcome.slot) {
      return { ok: false, error: outcome.error ?? 'The universe could not be saved.' };
    }
    fresh.currentSlotId = outcome.slot.id;
    this.notice = null;
    void this.enterRunFromState(fresh, outcome.slot.id, 'new');
    return { ok: true };
  }

  private loadFromSlot(slotId: string): ActionResult {
    const slot = this.saveManager.getSlot(slotId);
    if (!slot) return { ok: false, error: 'That save slot no longer exists.' };
    let state: GameState;
    try {
      state = GameState.fromSave(slot.data);
    } catch (error) {
      return { ok: false, error: `The record could not be read: ${error instanceof Error ? error.message : 'invalid data'}` };
    }
    state.currentSlotId = slot.id;
    void this.enterRunFromState(state, slot.id, 'load');
    return { ok: true };
  }

  private regenerate(config: GeneratorConfig): void {
    const oldSlot = this.state?.currentSlotId ?? null;
    const fresh = GameState.newGame(config);
    const data = fresh.toSaveData();
    let slotId = oldSlot;
    if (oldSlot) {
      const outcome = this.saveManager.overwriteSlot(oldSlot, data);
      if (!outcome.ok) {
        this.menu.showPause({ text: outcome.error ?? 'Regeneration could not be saved.', kind: 'warn' });
        return;
      }
    } else {
      const outcome = this.saveManager.createSlot(data);
      if (!outcome.ok || !outcome.slot) {
        this.menu.showPause({ text: outcome.error ?? 'No free save slot.', kind: 'warn' });
        return;
      }
      slotId = outcome.slot.id;
    }
    fresh.currentSlotId = slotId;
    this.notice = null;
    void this.enterRunFromState(fresh, slotId as string, 'new');
  }

  private async enterRunFromState(state: GameState, slotId: string, mode: 'new' | 'load'): Promise<void> {
    const token = ++this.runToken;
    this.switching = false;
    this.state = state;
    state.currentSlotId = slotId;
    this.bindRun(state);
    this.menu.hide();
    this.journal.close();
    this.settings.close();
    this.hud.clearToasts();
    this.hud.hide();
    this.setPhase('generating');
    this.hideVeil();
    const def = DIMENSIONS[state.dimension];
    this.showLoading('CALIBRATING DIMENSION', `${def.designation} ${def.name} — ${def.subtitle}`, 0);
    try {
      const build = await this.dimension.load(
        def,
        state.config,
        state.worldState(state.dimension),
        this.buildHooks(),
        this.effectiveQuality,
        (p) => this.setLoadingProgress(p),
      );
      if (token !== this.runToken || this.state !== state) return;

      this.gravity.reset();
      this.gravity.setBase(def.gravity);
      this.environment.setTideVisual(false);
      this.tideVisualActive = false;
      this.regenBoostTimer = 0;

      // place the player
      let px = state.position[0];
      let py = state.position[1];
      let pz = state.position[2];
      let yaw = state.yaw;
      let pitch = state.pitch;
      if (mode === 'new' || !Number.isFinite(px) || Math.hypot(px, pz) > 46.5 || py < -1 || py > 12) {
        px = build.spawn.position.x;
        py = build.spawn.position.y;
        pz = build.spawn.position.z;
        yaw = build.spawn.yaw;
        pitch = -0.04;
      }
      state.position = [px, py, pz];
      state.yaw = yaw;
      state.pitch = pitch;
      this.player.reset(new THREE.Vector3(px, py, pz), yaw, pitch);
      this.player.enabled = false;
      this.rig.setLook(yaw, pitch);
      this.rig.syncBaseFov();

      this.progression?.markVisited(def.id);
      state.worldState(state.dimension).visited = true;
      this.abilities?.onWorldChanged();

      // HUD + atmosphere
      this.hud.setDimension(def);
      this.hud.setSeed(state.seed);
      this.hud.setEnergy(state.energy, state.maxEnergy, 0);
      this.hud.setPortal(0, '', false);
      this.lastRegenEmitWhole = Math.floor(state.energy);
      this.refreshAbilityHud();
      this.audio.setDimension(def.ambientProfile);
      this.scheduleWorldEvent();
      this.autosaveAccum = 0;
      this.hudAccum = 0;
      this.achievementAccum = 0;
      this.lastWorldLoadAt = performance.now();
      this.lowFpsStreak = 0;

      this.hideLoading();
      this.setPhase('briefing');
      const briefing: BriefingData = {
        firstTime: !this.prefs.seenIntro,
        bindings: this.prefs.bindings,
        seed: state.seed,
        dimensionName: `${def.designation} ${def.name}`,
        note: mode === 'load' ? 'Signal reacquired from the archive.' : undefined,
      };
      this.menu.showBriefing(briefing);
      void this.hud.setClock(state.playSeconds);
    } catch (error) {
      if (token !== this.runToken || this.state !== state) return;
      console.error(error);
      const message = error instanceof Error ? error.message : 'Unknown error';
      this.failRun(`The universe could not be composed. ${message}`);
    }
  }

  private failRun(message: string): void {
    this.hideLoading();
    this.hideVeil();
    this.runToken++;
    this.switching = false;
    this.state = null;
    this.discovery = null;
    this.progression = null;
    this.abilities = null;
    this.player.enabled = false;
    void this.enterMenuBackdrop(message);
  }

  private enterVoid(): void {
    if (this.phase !== 'briefing' || !this.state) return;
    this.audioGesture();
    const firstTime = !this.prefs.seenIntro;
    if (firstTime) {
      this.prefs.seenIntro = true;
      this.saveManager.savePreferences(this.prefs);
    }
    this.menu.hide();
    this.hud.show();
    this.player.enabled = true;
    this.player.clearInput();
    this.rig.syncBaseFov();
    this.hud.setEnergy(this.state.energy, this.state.maxEnergy, 0);
    this.refreshAbilityHud();
    this.lastWorldLoadAt = performance.now();
    this.lowFpsStreak = 0;
    this.setPhase('playing');
    this.requestPointerLock();
    if (
      this.state.dimension === 0 &&
      this.discovery &&
      !this.discovery.isDiscovered('core:0') &&
      this.state.progression.discoveries.length === 0
    ) {
      this.events.emit('toast', {
        kind: 'info',
        title: 'ATTUNE THE ORIGIN CORE',
        detail: `Aim at the crimson core ahead and press ${formatKey(this.prefs.bindings.interact)}.`,
        duration: 7000,
      });
    }
  }

  // ------------------------------------------------------------------ pause / journal / menus

  private pauseGame(): void {
    if (!this.state || this.phase !== 'playing' || this.switching) return;
    if (this.portals.busy) this.portals.cancelCharge();
    this.abilities?.endUse();
    this.player.enabled = false;
    this.player.clearInput();
    this.interaction.hide();
    this.hud.hide();
    this.hud.clearToasts();
    this.setPhase('paused');
    let status: { text: string; kind: 'ok' | 'warn' } | undefined;
    if (this.state.currentSlotId) {
      const outcome = this.writeCurrentToSlot(this.state.currentSlotId);
      if (!outcome.ok) status = { text: `Autosave failed: ${outcome.error ?? 'unknown error'}`, kind: 'warn' };
    }
    this.menu.showPause(status);
    if (document.pointerLockElement === this.canvasEl()) document.exitPointerLock();
  }

  private resumeGame(): void {
    if (this.phase !== 'paused' || !this.state) return;
    if (this.settings.opened) this.settings.close();
    this.menu.hide();
    this.hud.show();
    this.player.clearInput();
    this.player.enabled = true;
    this.rig.syncBaseFov();
    this.hud.setEnergy(this.state.energy, this.state.maxEnergy, 0);
    this.refreshAbilityHud();
    this.lastWorldLoadAt = performance.now();
    this.lowFpsStreak = 0;
    this.setPhase('playing');
    this.audioGesture();
    this.requestPointerLock();
  }

  private openJournal(): void {
    if (this.phase !== 'playing' || !this.state || this.switching) return;
    if (this.portals.busy) return;
    this.abilities?.endUse();
    this.player.enabled = false;
    this.player.clearInput();
    this.interaction.hide();
    this.hud.hide();
    const data = this.buildJournalData();
    if (!data) return;
    this.setPhase('journal');
    this.journal.open(data);
    this.audio.playSfx('journal');
    if (document.pointerLockElement === this.canvasEl()) document.exitPointerLock();
  }

  private closeJournal(): void {
    if (this.phase !== 'journal' || !this.state) return;
    this.journal.close();
    this.hud.show();
    this.player.clearInput();
    this.player.enabled = true;
    this.rig.syncBaseFov();
    this.lastWorldLoadAt = performance.now();
    this.setPhase('playing');
    this.audioGesture();
    this.requestPointerLock();
  }

  private exitToMain(): void {
    if (!this.state) return;
    if (this.portals.busy) this.portals.cancelCharge();
    if (this.state.currentSlotId) this.writeCurrentToSlot(this.state.currentSlotId);
    this.runToken++;
    this.switching = false;
    this.state = null;
    this.discovery = null;
    this.progression = null;
    this.abilities = null;
    this.player.enabled = false;
    this.player.clearInput();
    this.journal.close();
    this.settings.close();
    this.hud.clearToasts();
    this.hud.hide();
    if (document.pointerLockElement === this.canvasEl()) document.exitPointerLock();
    void this.enterMenuBackdrop();
  }

  // ------------------------------------------------------------------ saving

  private persistLiveMatter(): void {
    if (!this.state) return;
    const def = this.dimension.currentDef;
    const ws = this.state.worldState(this.state.dimension);
    ws.forged = this.matter.serializeForged();
    if (def) ws.visited = true;
  }

  private buildSaveData(): SaveData | null {
    if (!this.state) return null;
    this.persistLiveMatter();
    this.state.position = [this.player.position.x, this.player.position.y, this.player.position.z];
    this.state.yaw = this.rig.yaw;
    this.state.pitch = this.rig.pitch;
    this.state.energy = clamp(this.state.energy, 0, this.state.maxEnergy);
    return this.state.toSaveData();
  }

  private writeCurrentToSlot(slotId: string): ActionResult {
    const data = this.buildSaveData();
    if (!data) return { ok: false, error: 'There is no active universe to save.' };
    const outcome = this.saveManager.writeSlot(slotId, data);
    if (!outcome.ok) return { ok: false, error: outcome.error ?? 'The save could not be written.' };
    if (this.state) this.state.currentSlotId = slotId;
    this.events.emit('save:changed', {});
    return { ok: true };
  }

  private saveToSlot(slotId: string): ActionResult {
    if (!this.state) return { ok: false, error: 'There is no active universe to save.' };
    return this.writeCurrentToSlot(slotId);
  }

  private autosave(): void {
    if (!this.state || !this.state.currentSlotId || this.autosaveInFlight || this.switching) return;
    const slotId = this.state.currentSlotId;
    const data = this.buildSaveData();
    if (!data) return;
    this.autosaveInFlight = true;
    const outcome = this.saveManager.overwriteSlot(slotId, data);
    this.autosaveInFlight = false;
    if (!outcome.ok && this.phase === 'playing') {
      this.events.emit('toast', {
        kind: 'warn',
        title: 'AUTOSAVE FAILED',
        detail: outcome.error ?? 'Browser storage may be full. Save manually from the pause menu.',
        duration: 5200,
      });
    }
  }

  // ------------------------------------------------------------------ discovery

  private handleAttuneCore(): void {
    if (!this.state || !this.discovery) return;
    const id = 'core:0';
    if (this.discovery.isDiscovered(id)) {
      const def = this.discovery.getDef(id);
      if (def) {
        this.events.emit('sfx', { name: 'attune' });
        this.events.emit('toast', { kind: 'info', title: def.title.toUpperCase(), detail: def.lore, duration: 7500 });
      }
      return;
    }
    this.recordDiscovery(id, new THREE.Vector3(0, 4.5, -10));
  }

  private recordDiscovery(id: string, position: THREE.Vector3): void {
    if (!this.state || !this.discovery || !this.progression) return;
    const def: DiscoveryDef | null = this.discovery.discover(id);
    if (!def) return;
    this.anomalies.markAttuned(id);
    const accent = DIMENSIONS[def.dimension]?.accent ?? this.accent;
    this.particles.spawnBurst(position, accent, 38, {
      speed: 3.9,
      life: 1.25,
      size: 8,
      spread: 0.55,
      upward: 0.65,
      brightness: 1.4,
    });
    this.environment.triggerPulse(0.9);
    this.rig.addShake(0.012, 0.22);
    this.events.emit('sfx', { name: def.category === 'gate' ? 'attune' : 'discovery' });
    this.events.emit('toast', {
      kind: 'discovery',
      title: def.title.toUpperCase(),
      detail: def.lore,
      duration: 8600,
    });
    this.events.emit('discovery:added', { id });
    this.progression.onDiscovery(def);
    this.autosaveAccum = Math.max(this.autosaveAccum, 10);
  }

  // ------------------------------------------------------------------ dimension crossing

  private async switchDimension(to: DimensionId): Promise<void> {
    if (!this.state || !this.abilities || this.switching || this.phase !== 'playing') return;
    const state = this.state;
    const fromDim = state.dimension;
    if (to === fromDim) return;
    const token = this.runToken;
    this.switching = true;
    this.abilities.endUse();
    this.abilities.useHeld = false;
    this.player.enabled = false;
    this.player.clearInput();
    this.interaction.hide();
    this.persistLiveMatter();
    this.hud.setHint({ text: '', visible: false });
    this.setPhase('transitioning');
    const fromDef = DIMENSIONS[fromDim];
    const toDef = DIMENSIONS[to];
    this.audio.setGravityHum(false, state.gravityMode);
    this.showVeil(toDef.name, `CROSSING THRESHOLD FROM ${fromDef.name}`);
    try {
      await this.delay(640);
      if (token !== this.runToken || this.state !== state) return;
      state.dimension = to;
      state.worldState(to).visited = true;
      this.progression?.markVisited(to);
      state.progression.stats.portalsUsed++;
      const gateId = `gate:${to}`;
      const gateIsNew = to !== 0 && !(this.discovery?.isDiscovered(gateId) ?? true);
      const build: GeneratedWorld = await this.dimension.load(
        toDef,
        state.config,
        state.worldState(to),
        this.buildHooks(),
        this.effectiveQuality,
        (p) => this.updateVeil(`COMPOSING ${toDef.name} · ${Math.round(p * 100)}%`),
      );
      if (token !== this.runToken || this.state !== state) return;

      this.gravity.reset();
      this.gravity.setBase(toDef.gravity);
      this.environment.setTideVisual(false);
      this.tideVisualActive = false;
      this.regenBoostTimer = 0;

      const spot = build.portalSpots.get(fromDim) ?? (fromDim !== 0 ? build.portalSpots.get(0) : undefined);
      const pos = spot ? spot.arrival : build.spawn.position;
      const yaw = spot ? spot.arrivalYaw : build.spawn.yaw;
      state.position = [pos.x, pos.y, pos.z];
      state.yaw = yaw;
      state.pitch = 0;
      this.player.reset(new THREE.Vector3(pos.x, pos.y, pos.z), yaw, 0);
      this.player.enabled = true;
      this.abilities.onWorldChanged();
      this.abilities.useHeld = false;
      this.rig.syncBaseFov();

      this.hud.setDimension(toDef);
      this.hud.setSeed(state.seed);
      this.hud.setPortal(0, '', false);
      this.hud.setEnergy(state.energy, state.maxEnergy, 0);
      this.lastRegenEmitWhole = Math.floor(state.energy);
      this.refreshAbilityHud();
      this.audio.setDimension(toDef.ambientProfile);
      this.audio.playSfx('event', 0.7);
      this.environment.triggerPulse(1.0);
      this.rig.addShake(0.03, 0.36);
      this.scheduleWorldEvent();
      this.autosaveAccum = 0;
      this.hudAccum = 0;
      this.lastWorldLoadAt = performance.now();
      this.lowFpsStreak = 0;
      this.switching = false;
      this.player.clearInput();
      this.setPhase('playing');
      this.hideVeil();
      this.player.enabled = true;
      this.requestPointerLock();

      if (gateIsNew) {
        this.recordDiscovery(gateId, new THREE.Vector3(pos.x, pos.y + 1.7, pos.z));
      } else {
        this.events.emit('toast', {
          kind: 'system',
          title: toDef.name,
          detail: `${toDef.subtitle}. ${toDef.description}`,
          duration: 5200,
        });
      }
      if (to === 0 && this.discovery && !this.discovery.isDiscovered('core:0') && this.discovery.discoveredDefs().length === 0) {
        this.events.emit('toast', {
          kind: 'info',
          title: 'ATTUNE THE ORIGIN CORE',
          detail: `Aim at the crimson core ahead and press ${formatKey(this.prefs.bindings.interact)}.`,
          duration: 6500,
        });
      }
    } catch (error) {
      if (token !== this.runToken || this.state !== state) return;
      console.error(error);
      this.switching = false;
      this.hideVeil();
      this.failRun(`The rift could not complete the crossing. ${error instanceof Error ? error.message : ''}`);
    }
  }

  // ------------------------------------------------------------------ HUD helpers

  private refreshAbilityHud(): void {
    if (!this.state) return;
    const available = ABILITY_ORDER.filter((a) => this.state!.hasAbility(a));
    const selected = this.state.selectedAbility;
    const info = ABILITY_INFO[selected] ?? ABILITY_INFO.gravity;
    const index = Math.max(0, available.indexOf(selected));
    this.hud.setAbility(info, index, Math.max(1, available.length), {
      mode: MODE_INFO[this.state.gravityMode]?.name ?? this.state.gravityMode,
      strength: this.state.strength,
      radius: this.state.radius,
      active: this.gravity.fieldActive,
    });
  }

  private doInteract(): void {
    if (this.phase !== 'playing' || !this.state || this.switching) return;
    if (this.portals.busy) return;
    const handled = this.interaction.interact();
    if (!handled) return;
    // Portal activation hides the hint immediately.
    if (this.portals.busy) {
      this.abilities?.endUse();
      this.player.enabled = false;
      this.interaction.hide();
    }
  }

  private abilityPress(): void {
    if (this.phase !== 'playing' || !this.abilities || this.portals.busy || this.switching) return;
    this.abilities.beginUse();
    this.refreshAbilityHud();
  }

  private respawnPlayer(): void {
    if (!this.state) return;
    const build = this.dimension.currentWorld;
    const spawn = build ? build.spawn : { position: new THREE.Vector3(0, 0.01, 10), yaw: 0 };
    this.player.reset(spawn.position, spawn.yaw, 0);
    this.player.enabled = true;
    this.abilities?.onWorldChanged();
    this.rig.syncBaseFov();
    this.state.position = [spawn.position.x, spawn.position.y, spawn.position.z];
    this.state.yaw = spawn.yaw;
    this.state.pitch = 0;
    this.rig.addShake(0.03, 0.3);
    this.events.emit('sfx', { name: 'respawn' });
    this.hud.feedback('SIGNAL RESTORED', true);
    this.environment.triggerPulse(0.35);
  }

  // ------------------------------------------------------------------ world events

  private scheduleWorldEvent(): void {
    this.eventTimer = 26 + Math.random() * 22;
  }

  private updateWorldEvents(dt: number): void {
    if (this.tideVisualActive && this.gravity.modifierRemaining <= 0) {
      this.tideVisualActive = false;
      this.environment.setTideVisual(false);
    }
    if (this.regenBoostTimer > 0) this.regenBoostTimer = Math.max(0, this.regenBoostTimer - dt);
    if (!this.state || this.portals.busy || this.switching) return;
    this.eventTimer -= dt;
    if (this.eventTimer > 0) return;
    this.scheduleWorldEvent();
    const def = DIMENSIONS[this.state.dimension];
    const forced = this.forcedEvent;
    this.forcedEvent = null;
    const roll = forced === 'tide' ? 0.1 : forced === 'surge' ? 0.5 : forced === 'drift' ? 0.9 : Math.random();
    if (roll < 0.45) {
      const lighter = Math.random() < 0.55;
      const label = def.id === 1 ? 'EMBER TIDE' : def.id === 2 ? 'FOLD TIDE' : def.id === 3 ? 'CRUSH TIDE' : 'GRAVITY TIDE';
      const title = `${label} — ${lighter ? 'EBB' : 'SURGE'}`;
      const multiplier = lighter ? (def.id === 3 ? 0.74 : 0.62) : def.id === 1 ? 1.3 : 1.18;
      const duration = 10 + Math.random() * 4;
      this.gravity.applyTide(multiplier, duration, label.toLowerCase());
      this.environment.setTideVisual(true, def.accent);
      this.tideVisualActive = true;
      this.events.emit('toast', {
        kind: 'system',
        title,
        detail: lighter ? 'Gravity briefly weakens. Jumps reach farther.' : 'Gravity briefly deepens. Every fall is heavier.',
        duration: 4400,
      });
      this.events.emit('sfx', { name: 'event' });
      this.environment.triggerPulse(0.6);
    } else if (roll < 0.72) {
      this.regenBoostTimer = 12;
      this.events.emit('toast', {
        kind: 'system',
        title: 'RESONANCE SURGE',
        detail: 'Passive energy regeneration is briefly amplified.',
        duration: 4200,
      });
      this.events.emit('sfx', { name: 'event' });
      this.environment.triggerPulse(0.5);
    } else {
      let moved = 0;
      const bodies = this.matter.bodies;
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (!b.active || b.state !== 'dormant') continue;
        b.velocity.x += (Math.random() - 0.5) * 2.4;
        b.velocity.y += Math.random() * 0.9;
        b.velocity.z += (Math.random() - 0.5) * 2.4;
        b.angular.x += (Math.random() - 0.5) * 0.8;
        b.angular.y += (Math.random() - 0.5) * 0.8;
        moved++;
      }
      if (moved > 0) {
        this.events.emit('toast', {
          kind: 'system',
          title: 'SPATIAL DRIFT',
          detail: 'Loose matter has shifted slightly. The composition is not fixed.',
          duration: 4200,
        });
        this.events.emit('sfx', { name: 'event', intensity: 0.7 });
        this.environment.triggerPulse(0.35);
      }
    }
  }

  // ------------------------------------------------------------------ journal & info data

  private buildJournalData(): JournalData | null {
    if (!this.state || !this.discovery || !this.progression) return null;
    const state = this.state;
    const defs = this.discovery.discoveredDefs();
    const level = this.progression.level();
    const data: JournalData = {
      level,
      insight: state.progression.insight,
      nextLevelAt: level >= 9 ? null : level * 5,
      discoveries: defs.length,
      total: this.discovery.totalDiscoveries(state.config),
      fragments: this.discovery.discoveredFragments().length,
      fragmentsTotal: this.discovery.totalFragments(state.config),
      defs,
      unresolved: this.discovery.unresolvedByDimension(state.config),
      abilities: ABILITY_ORDER.map((id) => ({
        code: ABILITY_INFO[id].code,
        name: ABILITY_INFO[id].name,
        description: ABILITY_INFO[id].description,
        cost: ABILITY_INFO[id].cost,
        unlocked: state.hasAbility(id),
        selected: state.selectedAbility === id,
      })),
      modes: MODE_ORDER.map((m) => ({
        name: MODE_INFO[m].name,
        description: MODE_INFO[m].description,
        unlocked: state.hasMode(m),
      })),
      achievements: ACHIEVEMENTS.map((a) => ({
        title: a.title,
        detail: a.detail,
        unlocked: state.progression.achievements.includes(a.id),
      })),
      dimension: DIMENSIONS[state.dimension],
    };
    return data;
  }

  private getWorldInfoData(): WorldInfoData | null {
    if (!this.state || !this.discovery || !this.progression) return null;
    const state = this.state;
    const def = DIMENSIONS[state.dimension];
    const defs = this.discovery.discoveredDefs();
    const stats = state.progression.stats;
    return {
      seed: state.seed,
      presetLabel: PRESET_LABELS[state.config.preset] ?? state.config.preset,
      presetDescription: PRESET_DESCRIPTIONS[state.config.preset] ?? '',
      config: { ...state.config },
      dimensionName: def.name,
      dimensionCode: def.designation,
      dimensionSubtitle: def.subtitle,
      energy: state.energy,
      maxEnergy: state.maxEnergy,
      level: this.progression.level(),
      insight: state.progression.insight,
      discoveries: defs.length,
      total: this.discovery.totalDiscoveries(state.config),
      fragments: this.discovery.discoveredFragments().length,
      playSeconds: state.playSeconds,
      unresolved: this.discovery.unresolvedByDimension(state.config),
      stats: {
        motesCollected: stats.motesCollected,
        matterSpawned: stats.matterSpawned,
        matterDestroyed: stats.matterDestroyed,
        matterTransformed: stats.matterTransformed,
        gravitySeconds: stats.gravitySeconds,
        portalsUsed: stats.portalsUsed,
        distanceTraveled: stats.distanceTraveled,
        dimensionsVisited: stats.dimensionsVisited.length,
      },
    };
  }

  // ------------------------------------------------------------------ frame loop

  private frame(dt: number, elapsed: number): void {
    this.elapsed = elapsed;
    const phase = this.phase;
    if (phase === 'boot' || phase === 'menu') {
      this.updateMenuScene(dt, elapsed);
      this.renderer.render();
      return;
    }
    if (!this.state) {
      this.updateIdleScene(dt, elapsed);
      this.renderer.render();
      return;
    }
    switch (phase) {
      case 'playing':
        this.updatePlaying(dt, elapsed);
        break;
      case 'briefing':
        this.updateAmbient(dt, elapsed, false);
        break;
      case 'paused':
      case 'journal':
        this.updateAmbient(dt, elapsed, true);
        break;
      case 'generating':
      case 'transitioning':
        this.particles.update(dt, elapsed);
        this.environment.update(dt, elapsed, this.camera.position);
        break;
      default:
        break;
    }
    this.renderer.render();
  }

  private updateIdleScene(dt: number, elapsed: number): void {
    this.particles.update(dt, elapsed);
    if (this.dimension.currentWorld) {
      this.environment.update(dt, elapsed, this.camera.position);
      this.dimension.update(dt, elapsed);
    }
  }

  private updateMenuScene(dt: number, elapsed: number): void {
    this.updateIdleScene(dt, elapsed);
    if (!this.dimension.currentWorld) return;
    this.anomalies.update(dt, elapsed, FAR_POINT, 0);
    // slow orbital camera around the Origin Core
    const t = elapsed * 0.045 + this.menuStartAngle;
    this.camera.position.set(Math.sin(t) * 23.5, 8.6 + Math.sin(elapsed * 0.11) * 1.15, Math.cos(t) * 23.5 - 3);
    this.camera.lookAt(0, 4.0, -8);
    if (Math.abs(this.camera.fov - 62) > 0.01) {
      this.camera.fov = 62;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Animated atmosphere for non-playing phases that are not paused. */
  private updateAmbient(dt: number, elapsed: number, frozen: boolean): void {
    this.environment.update(dt, elapsed, this.camera.position);
    this.particles.update(dt, elapsed);
    if (this.dimension.currentWorld) {
      // core rings and drifters can keep moving; portals cool down
      if (!frozen) this.dimension.update(dt, elapsed);
      if (this.anomalies.sensorActive) {
        this.anomalies.update(dt, elapsed, this.player.position, this.rig.yaw);
      }
    }
    this.visuals.update(elapsed, this.camera, false, ZERO, 0, 'attract', false, null);
  }

  private updatePlaying(dt: number, elapsed: number): void {
    if (!this.state || !this.abilities) return;
    const state = this.state;

    this.gravity.update(dt);
    this.updateWorldEvents(dt);

    // lock movement during a portal charge
    this.player.enabled = !this.portals.busy && !this.switching;
    this.player.update(dt);

    // distance walked and play time
    state.progression.stats.distanceTraveled += this.player.distanceMoved;
    this.player.distanceMoved = 0;
    state.playSeconds += dt;

    if (this.portals.busy && this.abilities.useHeld) this.abilities.endUse();
    this.abilities.update(dt);

    this.matter.update(dt, elapsed, this.physics, this.gravity);

    // dimension update advances the generator, portals and their charge state
    this.dimension.update(dt, elapsed);
    if (this.phase !== 'playing' || this.switching) return;

    this.environment.update(dt, elapsed, this.camera.position);
    this.particles.update(dt, elapsed);
    this.anomalies.update(dt, elapsed, this.player.position, this.rig.yaw);
    this.interaction.update(this.camera);

    const harvestPoint = this.matter.hasCollecting() && this.matter.getCollectPoint(TMP_HARVEST) ? TMP_HARVEST : null;
    this.visuals.update(
      elapsed,
      this.camera,
      this.gravity.fieldActive,
      this.gravity.fieldTarget,
      this.gravity.fieldRadius,
      this.gravity.fieldMode,
      harvestPoint !== null,
      harvestPoint,
    );

    // passive energy regeneration (faster during resonance surges)
    const def = DIMENSIONS[state.dimension];
    if (state.energy < state.maxEnergy && this.progression) {
      const rate = def.energyRegen * (this.regenBoostTimer > 0 ? 2.2 : 1);
      state.energy = Math.min(state.maxEnergy, state.energy + rate * dt);
      const whole = Math.floor(state.energy);
      if (whole !== this.lastRegenEmitWhole) {
        this.lastRegenEmitWhole = whole;
        this.progression.notifyEnergy();
      }
    }

    // fell off the sector: restore at the dimension's entry point
    const killY = this.dimension.currentWorld?.killY ?? -34;
    if (this.player.position.y < killY && !this.portals.busy) {
      this.respawnPlayer();
    }

    // HUD throttled elements
    this.hudAccum += dt;
    if (this.hudAccum >= 0.12) {
      this.hudAccum = 0;
      this.hud.setClock(state.playSeconds);
      this.hud.setSensor(this.anomalies.sensorActive, this.anomalies.sensorDistance, this.anomalies.sensorAngle, this.anomalies.sensorLabel);
    }

    // periodic achievement checks
    this.achievementAccum += dt;
    if (this.achievementAccum >= 1) {
      this.achievementAccum = 0;
      this.progression?.checkAchievements();
    }

    // periodic autosave
    this.autosaveAccum += dt;
    if (this.autosaveAccum >= 20) {
      this.autosaveAccum = 0;
      this.autosave();
    }
  }

  // ------------------------------------------------------------------ test hooks

  /** Read-only snapshot for automated checks and debugging. */
  debugSnapshot(): Record<string, unknown> {
    const state = this.state;
    const def = DIMENSIONS[state?.dimension ?? 0];
    return {
      phase: this.phase,
      menuScreen: this.menu.currentScreen,
      settingsOpen: this.settings.opened,
      journalOpen: this.journal.opened,
      audioInitialized: this.audio.isInitialized,
      audioState: this.audio.contextState,
      pointerLocked: document.pointerLockElement === this.canvasEl(),
      effectiveQuality: this.effectiveQuality,
      adaptiveScale: this.renderer.adaptiveResolutionScale,
      fps: Math.round(this.loop.currentFps),
      dimension: state?.dimension ?? null,
      dimensionName: def.name,
      seed: state?.seed ?? null,
      config: state ? { ...state.config } : null,
      energy: state ? Math.round(state.energy * 10) / 10 : null,
      maxEnergy: state?.maxEnergy ?? null,
      selectedAbility: state?.selectedAbility ?? null,
      gravityMode: state?.gravityMode ?? null,
      strength: state?.strength ?? null,
      radius: state?.radius ?? null,
      abilities: state ? [...state.progression.unlockedAbilities] : [],
      modes: state ? [...state.progression.unlockedModes] : [],
      discoveries: state ? [...state.progression.discoveries] : [],
      achievements: state ? [...state.progression.achievements] : [],
      insight: state?.progression.insight ?? null,
      position: state ? [this.player.position.x, this.player.position.y, this.player.position.z] : null,
      yaw: this.rig.yaw,
      pitch: this.rig.pitch,
      fieldActive: this.gravity.fieldActive,
      fieldTarget: [this.gravity.fieldTarget.x, this.gravity.fieldTarget.y, this.gravity.fieldTarget.z],
      bodiesActive: this.matter.getActiveMatterCount(),
      motesActive: this.matter.getActiveMoteCount(),
      collecting: this.matter.hasCollecting(),
      anomalies: this.anomalies.sensorActive,
      sensorLabel: this.anomalies.sensorLabel,
      portalsBusy: this.portals.busy,
      switching: this.switching,
      grounded: this.player.grounded,
      interactTarget: this.interaction.getCurrent()?.id ?? null,
      slotId: state?.currentSlotId ?? null,
      slots: this.saveManager.getSlots().map((s) => ({
        id: s.id,
        name: s.name,
        seed: s.data.seed,
        dimension: s.data.dimension,
        updatedAt: s.updatedAt,
        discoveries: s.data.progression.discoveries.length,
      })),
      stats: state ? { ...state.progression.stats, dimensionsVisited: [...state.progression.stats.dimensionsVisited], abilitiesUsed: { ...state.progression.stats.abilitiesUsed } } : null,
      notices: this.notice,
    };
  }

  debugEnterVoid(): void {
    this.enterVoid();
  }

  debugSetLook(yaw: number, pitch: number): void {
    this.rig.setLook(yaw, pitch);
    if (this.phase === 'playing') {
      this.rig.update(0.016, this.player.position, 0, 0, 0, 0);
    }
  }

  debugAimAt(x: number, y: number, z: number): void {
    const eyeX = this.player.position.x;
    const eyeY = this.player.position.y + 1.68;
    const eyeZ = this.player.position.z;
    const dx = x - eyeX;
    const dy = y - eyeY;
    const dz = z - eyeZ;
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    this.rig.setLook(yaw, pitch);
    if (this.phase === 'playing') this.rig.update(0.016, this.player.position, 0, 0, 0, 0);
  }

  debugTeleport(x: number, y: number, z: number, yaw?: number, pitch?: number): void {
    this.player.position.set(x, y, z);
    this.player.velocity.set(0, 0, 0);
    if (yaw !== undefined) this.rig.yaw = yaw;
    if (pitch !== undefined) this.rig.pitch = pitch;
    this.player.grounded = false;
    this.rig.update(0.016, this.player.position, 0, 0, 0, 0);
    if (this.state) {
      this.state.position = [x, y, z];
      this.state.yaw = this.rig.yaw;
      this.state.pitch = this.rig.pitch;
    }
  }

  debugAbility(active: boolean): void {
    if (active) this.abilityPress();
    else this.abilities?.endUse();
  }

  debugSelectAbility(id: AbilityId): void {
    this.abilities?.selectAbility(id);
  }

  debugCycleMode(): void {
    this.abilities?.cycleMode();
  }

  debugInteract(): boolean {
    if (this.phase !== 'playing' || !this.state) return false;
    this.interaction.update(this.camera);
    const before = this.state.progression.discoveries.length;
    this.doInteract();
    return this.state.progression.discoveries.length > before || this.portals.busy;
  }

  debugPause(): void {
    this.pauseGame();
  }

  debugResume(): void {
    this.resumeGame();
  }

  debugOpenJournal(): void {
    this.openJournal();
  }

  debugCloseJournal(): void {
    this.closeJournal();
  }

  debugCloseSettings(): void {
    if (this.settings.opened) this.onSettingsClose();
  }

  debugRefreshInteraction(): void {
    this.interaction.update(this.camera);
  }

  debugTriggerWorldEvent(kind?: 'tide' | 'surge' | 'drift'): void {
    if (kind === 'tide') {
      this.forcedEvent = 'tide';
      this.eventTimer = 0.0001;
    }
    else if (kind === 'surge') {
      this.regenBoostTimer = 12;
    } else if (kind === 'drift') {
      const bodies = this.matter.bodies;
      for (const b of bodies) {
        if (b.active && b.state === 'dormant') {
          b.velocity.x += (Math.random() - 0.5) * 2.4;
          b.velocity.y += Math.random() * 0.9;
          b.velocity.z += (Math.random() - 0.5) * 2.4;
        }
      }
    }
  }

  debugResetEventTimer(seconds: number): void {
    this.eventTimer = seconds;
  }

  debugSetAnomalyDiscoveredForTest(index: number): void {
    // helper for automated checks that need a deterministic discovery count
    if (!this.state || !this.discovery || !this.progression) return;
    const defs = [...this.state.progression.discoveries];
    void defs;
    const id = `anomaly:${this.state.dimension}:${index}`;
    if (this.discovery.isDiscovered(id)) return;
    this.recordDiscovery(id, new THREE.Vector3(0, 3, 0));
  }

  debugWriteSlot(slotId: string): ActionResult {
    return this.saveToSlot(slotId);
  }

  debugWait(ms: number): Promise<void> {
    return this.delay(ms);
  }
}

const TMP_HARVEST = new THREE.Vector3();

void NEXT_FRAME;
