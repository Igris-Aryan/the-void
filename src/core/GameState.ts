export type DimensionId = 0 | 1 | 2 | 3;
export const DIMENSION_IDS: DimensionId[] = [0, 1, 2, 3];

export type GravityMode = 'attract' | 'repel' | 'orbit';
export type AbilityId = 'gravity' | 'harvest' | 'forge' | 'disrupt';
export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';
export type QualitySetting = QualityLevel | 'auto';
export type WorldPreset = 'monolith' | 'shards' | 'lattice' | 'fracture';
export type GamePhase =
  | 'boot'
  | 'menu'
  | 'generating'
  | 'briefing'
  | 'playing'
  | 'paused'
  | 'journal'
  | 'transitioning';

export type BindingName =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'jump'
  | 'sprint'
  | 'interact'
  | 'cycleAbility'
  | 'cycleMode'
  | 'forceDown'
  | 'forceUp'
  | 'radiusDown'
  | 'radiusUp'
  | 'journal';

export type KeyBindings = Record<BindingName, string>;

export const DEFAULT_BINDINGS: KeyBindings = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  sprint: 'ShiftLeft',
  interact: 'KeyE',
  cycleAbility: 'KeyQ',
  cycleMode: 'KeyR',
  forceDown: 'KeyZ',
  forceUp: 'KeyX',
  radiusDown: 'KeyC',
  radiusUp: 'KeyV',
  journal: 'KeyJ',
};

export const BINDING_LABELS: Record<BindingName, string> = {
  forward: 'Move forward',
  back: 'Move back',
  left: 'Strafe left',
  right: 'Strafe right',
  jump: 'Jump',
  sprint: 'Sprint',
  interact: 'Interact / attune',
  cycleAbility: 'Cycle ability',
  cycleMode: 'Cycle gravity mode',
  forceDown: 'Force strength −',
  forceUp: 'Force strength +',
  radiusDown: 'Field radius −',
  radiusUp: 'Field radius +',
  journal: 'Discovery journal',
};

export interface GeneratorConfig {
  seed: string;
  preset: WorldPreset;
  structureDensity: number;
  anomalyFrequency: number;
  driftSpeed: number;
  matterDensity: number;
}

export const PRESET_LABELS: Record<WorldPreset, string> = {
  monolith: 'Monolith Field',
  shards: 'Shard Archipelago',
  lattice: 'Orbital Lattice',
  fracture: 'Fractured Ring',
};

export const PRESET_DESCRIPTIONS: Record<WorldPreset, string> = {
  monolith: 'Silent slabs on an outer ring. Architecture as pressure.',
  shards: 'Drifting fragments and splinter fields. Nothing whole.',
  lattice: 'Open frames and suspended geometry. Structure as thought.',
  fracture: 'Broken arches and tall pylons. A test that did not finish.',
};

export interface Preferences {
  quality: QualitySetting;
  sensitivity: number;
  fov: number;
  masterVolume: number;
  ambientVolume: number;
  sfxVolume: number;
  muted: boolean;
  invertY: boolean;
  bindings: KeyBindings;
  seenIntro: boolean;
}

export function defaultPreferences(): Preferences {
  return {
    quality: 'auto',
    sensitivity: 1,
    fov: 78,
    masterVolume: 0.8,
    ambientVolume: 0.65,
    sfxVolume: 0.8,
    muted: false,
    invertY: false,
    bindings: { ...DEFAULT_BINDINGS },
    seenIntro: false,
  };
}

export interface ForgedMatterRecord {
  id: string;
  kind: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  state: 'dormant' | 'resonant';
  scale: number;
}

export interface WorldState {
  collected: string[];
  destroyed: string[];
  transformed: string[];
  forged: ForgedMatterRecord[];
  visited: boolean;
}

export function emptyWorldState(): WorldState {
  return { collected: [], destroyed: [], transformed: [], forged: [], visited: false };
}

export interface StatsData {
  motesCollected: number;
  matterSpawned: number;
  matterDestroyed: number;
  matterTransformed: number;
  gravitySeconds: number;
  portalsUsed: number;
  distanceTraveled: number;
  playSeconds: number;
  dimensionsVisited: DimensionId[];
  abilitiesUsed: Record<AbilityId, number>;
}

export interface ProgressionData {
  unlockedAbilities: AbilityId[];
  unlockedModes: GravityMode[];
  discoveries: string[];
  achievements: string[];
  insight: number;
  stats: StatsData;
}

export function defaultStats(): StatsData {
  return {
    motesCollected: 0,
    matterSpawned: 0,
    matterDestroyed: 0,
    matterTransformed: 0,
    gravitySeconds: 0,
    portalsUsed: 0,
    distanceTraveled: 0,
    playSeconds: 0,
    dimensionsVisited: [0],
    abilitiesUsed: { gravity: 0, harvest: 0, forge: 0, disrupt: 0 },
  };
}

export interface SaveData {
  version: 1;
  seed: string;
  config: GeneratorConfig;
  dimension: DimensionId;
  position: [number, number, number];
  yaw: number;
  pitch: number;
  energy: number;
  maxEnergy: number;
  selectedAbility: AbilityId;
  gravityMode: GravityMode;
  strength: number;
  radius: number;
  progression: ProgressionData;
  worldStates: Record<string, WorldState>;
  playSeconds: number;
  savedAt: number;
}

export function worldKey(dimension: DimensionId): string {
  return `d${dimension}`;
}

export class GameState {
  seed: string;
  config: GeneratorConfig;
  dimension: DimensionId;
  position: [number, number, number];
  yaw: number;
  pitch: number;
  energy: number;
  maxEnergy: number;
  selectedAbility: AbilityId;
  gravityMode: GravityMode;
  strength: number;
  radius: number;
  progression: ProgressionData;
  worldStates: Record<string, WorldState>;
  playSeconds: number;
  /** Slot this run is bound to. Not part of SaveData. */
  currentSlotId: string | null = null;
  /** True when a loaded save had to repair fields. */
  recoveredFromDamage = false;

  private constructor(config: GeneratorConfig) {
    this.seed = config.seed;
    this.config = { ...config };
    this.dimension = 0;
    this.position = [0, 0, 9];
    this.yaw = 0;
    this.pitch = -0.04;
    this.energy = 65;
    this.maxEnergy = 100;
    this.selectedAbility = 'gravity';
    this.gravityMode = 'attract';
    this.strength = 26;
    this.radius = 10;
    this.progression = {
      unlockedAbilities: ['gravity', 'harvest'],
      unlockedModes: ['attract', 'repel'],
      discoveries: [],
      achievements: [],
      insight: 0,
      stats: defaultStats(),
    };
    this.worldStates = {};
    for (const id of DIMENSION_IDS) this.worldStates[worldKey(id)] = emptyWorldState();
    this.playSeconds = 0;
  }

  static newGame(config: GeneratorConfig): GameState {
    const clean: GeneratorConfig = {
      seed: sanitizeSeed(config.seed) || 'VOID-0000',
      preset: config.preset,
      structureDensity: clamp(config.structureDensity, 0.5, 1.5),
      anomalyFrequency: clamp(config.anomalyFrequency, 0.5, 1.5),
      driftSpeed: clamp(config.driftSpeed, 0.2, 2),
      matterDensity: clamp(config.matterDensity, 0.5, 1.5),
    };
    return new GameState(clean);
  }

  static fromSave(data: SaveData): GameState {
    const state = new GameState(data.config);
    state.dimension = data.dimension;
    state.position = [data.position[0], data.position[1], data.position[2]];
    state.yaw = data.yaw;
    state.pitch = data.pitch;
    state.energy = data.energy;
    state.maxEnergy = data.maxEnergy;
    state.selectedAbility = data.selectedAbility;
    state.gravityMode = data.gravityMode;
    state.strength = data.strength;
    state.radius = data.radius;
    state.progression = {
      unlockedAbilities: [...data.progression.unlockedAbilities],
      unlockedModes: [...data.progression.unlockedModes],
      discoveries: [...data.progression.discoveries],
      achievements: [...data.progression.achievements],
      insight: data.progression.insight,
      stats: {
        ...defaultStats(),
        ...data.progression.stats,
        dimensionsVisited: [...data.progression.stats.dimensionsVisited],
        abilitiesUsed: { ...defaultStats().abilitiesUsed, ...data.progression.stats.abilitiesUsed },
      },
    };
    state.worldStates = {};
    for (const id of DIMENSION_IDS) {
      state.worldStates[worldKey(id)] = emptyWorldState();
    }
    for (const key of Object.keys(data.worldStates)) {
      const ws = data.worldStates[key];
      if (!ws) continue;
      state.worldStates[key] = {
        collected: [...ws.collected],
        destroyed: [...ws.destroyed],
        transformed: [...ws.transformed],
        forged: ws.forged.map((f) => ({ ...f })),
        visited: ws.visited,
      };
    }
    state.playSeconds = data.playSeconds;
    return state;
  }

  worldState(dimension: DimensionId = this.dimension): WorldState {
    const key = worldKey(dimension);
    const ws = this.worldStates[key] ?? emptyWorldState();
    this.worldStates[key] = ws;
    return ws;
  }

  toSaveData(now = Date.now()): SaveData {
    const wsCopy: Record<string, WorldState> = {};
    for (const key of Object.keys(this.worldStates)) {
      const ws = this.worldStates[key];
      wsCopy[key] = {
        collected: [...ws.collected],
        destroyed: [...ws.destroyed],
        transformed: [...ws.transformed],
        forged: ws.forged.map((f) => ({ ...f })),
        visited: ws.visited,
      };
    }
    return {
      version: 1,
      seed: this.seed,
      config: { ...this.config },
      dimension: this.dimension,
      position: [this.position[0], this.position[1], this.position[2]],
      yaw: this.yaw,
      pitch: this.pitch,
      energy: this.energy,
      maxEnergy: this.maxEnergy,
      selectedAbility: this.selectedAbility,
      gravityMode: this.gravityMode,
      strength: this.strength,
      radius: this.radius,
      progression: {
        unlockedAbilities: [...this.progression.unlockedAbilities],
        unlockedModes: [...this.progression.unlockedModes],
        discoveries: [...this.progression.discoveries],
        achievements: [...this.progression.achievements],
        insight: this.progression.insight,
        stats: {
          ...this.progression.stats,
          dimensionsVisited: [...this.progression.stats.dimensionsVisited],
          abilitiesUsed: { ...this.progression.stats.abilitiesUsed },
        },
      },
      worldStates: wsCopy,
      playSeconds: this.playSeconds,
      savedAt: now,
    };
  }

  hasAbility(ability: AbilityId): boolean {
    return this.progression.unlockedAbilities.includes(ability);
  }

  hasMode(mode: GravityMode): boolean {
    return this.progression.unlockedModes.includes(mode);
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function sanitizeSeed(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9 _\-]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 24);
}

export function randomSeed(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  for (let i = 0; i < 8; i++) out += alphabet[bytes[i] % alphabet.length];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}
