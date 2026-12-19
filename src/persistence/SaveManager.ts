import {
  DIMENSION_IDS,
  PRESET_LABELS,
  clamp,
  defaultPreferences,
  defaultStats,
  emptyWorldState,
  sanitizeSeed,
  worldKey,
  type AbilityId,
  type BindingName,
  type DimensionId,
  type ForgedMatterRecord,
  type GameState,
  type GeneratorConfig,
  type GravityMode,
  type KeyBindings,
  type Preferences,
  type ProgressionData,
  type QualitySetting,
  type SaveData,
  type StatsData,
  type WorldPreset,
  type WorldState,
} from '../core/GameState';
import { DEFAULT_BINDINGS, BINDING_LABELS } from '../core/GameState';

const SAVE_KEY = 'the-void:saves:v1';
const PREFS_KEY = 'the-void:prefs:v1';
const BACKUP_PREFIX = 'the-void:backup:';
export const SAVE_VERSION = 1;
export const MAX_SLOTS = 3;

export interface SaveSlot {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  data: SaveData;
}

interface SaveCollection {
  version: 1;
  slots: SaveSlot[];
}

export interface SlotLoadResult {
  slots: SaveSlot[];
  notice: string | null;
  persistent: boolean;
}

export interface PrefsLoadResult {
  prefs: Preferences;
  notice: string | null;
}

export interface SaveOutcome {
  ok: boolean;
  slot?: SaveSlot;
  error?: string;
  repaired?: boolean;
}

const ABILITIES: AbilityId[] = ['gravity', 'harvest', 'forge', 'disrupt'];
const MODES: GravityMode[] = ['attract', 'repel', 'orbit'];
const PRESETS: WorldPreset[] = ['monolith', 'shards', 'lattice', 'fracture'];
const QUALITIES: QualitySetting[] = ['auto', 'low', 'medium', 'high', 'ultra'];
const ROMAN = ['I', 'II', 'III'];

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
function isStr(v: unknown): v is string {
  return typeof v === 'string';
}
function numOr(v: unknown, fallback: number, min: number, max: number, repaired: { value: boolean }): number {
  if (!isNum(v)) {
    repaired.value = true;
    return fallback;
  }
  const c = clamp(v, min, max);
  if (c !== v) repaired.value = true;
  return c;
}
function stringArray(v: unknown, repaired: { value: boolean }): string[] {
  if (!Array.isArray(v)) {
    repaired.value = true;
    return [];
  }
  const out: string[] = [];
  for (const item of v) {
    if (isStr(item)) {
      if (!out.includes(item)) out.push(item);
    } else repaired.value = true;
  }
  return out;
}

/**
 * Versioned localStorage persistence with quarantine of damaged data.
 * Corrupt or invalid data is copied to a backup key before anything is
 * replaced, and the UI is told through notices.
 */
export class SaveManager {
  private storage: Storage;
  private persistent = true;
  private storageNotice: string | null = null;
  private slots: SaveSlot[] = [];
  private loaded = false;

  constructor() {
    this.storage = this.openStorage();
  }

  private openStorage(): Storage {
    try {
      const test = '__void_test__';
      window.localStorage.setItem(test, '1');
      window.localStorage.removeItem(test);
      return window.localStorage;
    } catch {
      this.persistent = false;
      this.storageNotice = 'Browser storage is unavailable. Progress will last only for this tab.';
      return new MemoryStorage();
    }
  }

  private backup(raw: string, reason: string): string | null {
    try {
      const key = `${BACKUP_PREFIX}${Date.now()}:${Math.floor(Math.random() * 1e6)}`;
      this.storage.setItem(key, JSON.stringify({ reason, at: Date.now(), raw }));
      return key;
    } catch {
      return null;
    }
  }

  private readCollection(): SaveCollection | null {
    const raw = this.storage.getItem(SAVE_KEY);
    if (raw === null) return { version: 1, slots: [] };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.slots)) {
        throw new Error('Unsupported save format');
      }
      return parsed as unknown as SaveCollection;
    } catch (error) {
      this.backup(raw, error instanceof Error ? error.message : 'unreadable');
      return null;
    }
  }

  private writeCollection(): boolean {
    try {
      const collection: SaveCollection = { version: 1, slots: this.slots };
      this.storage.setItem(SAVE_KEY, JSON.stringify(collection));
      return true;
    } catch {
      return false;
    }
  }

  /** Loads and validates all slots. Never throws. */
  loadSlots(): SlotLoadResult {
    if (this.loaded) return { slots: this.slots, notice: null, persistent: this.persistent };
    this.loaded = true;
    const notices: string[] = [];
    if (this.storageNotice) notices.push(this.storageNotice);
    const collection = this.readCollection();
    if (!collection) {
      this.slots = [];
      this.writeCollection();
      notices.push('Saved data could not be read. It was copied to a backup, and the save list was reset.');
      return { slots: this.slots, notice: notices.join(' '), persistent: this.persistent };
    }

    const valid: SaveSlot[] = [];
    let repairedAny = false;
    let quarantined = 0;
    const seenIds = new Set<string>();
    for (const rawSlot of collection.slots) {
      if (!isRecord(rawSlot)) {
        quarantined++;
        continue;
      }
      const id = isStr(rawSlot.id) && /^slot-[1-9]\d*$/.test(rawSlot.id) ? rawSlot.id : '';
      if (!id || seenIds.has(id)) {
        quarantined++;
        continue;
      }
      const validated = validateSaveData(rawSlot.data, id);
      if (!validated) {
        this.backup(JSON.stringify(rawSlot), 'invalid slot');
        quarantined++;
        continue;
      }
      seenIds.add(id);
      if (validated.repaired) repairedAny = true;
      const createdAt = isNum(rawSlot.createdAt) && rawSlot.createdAt > 0 ? rawSlot.createdAt : validated.data.savedAt;
      const updatedAt = isNum(rawSlot.updatedAt) && rawSlot.updatedAt > 0 ? rawSlot.updatedAt : validated.data.savedAt;
      valid.push({
        id,
        name: isStr(rawSlot.name) && rawSlot.name ? rawSlot.name : this.slotName(id),
        createdAt,
        updatedAt,
        data: validated.data,
      });
    }
    valid.sort((a, b) => a.createdAt - b.createdAt);
    this.slots = valid.slice(0, MAX_SLOTS);
    if (quarantined > 0) {
      notices.push(
        `${quarantined} damaged save${quarantined === 1 ? ' was' : 's were'} set aside in a backup. Other saves are intact.`,
      );
    }
    if (repairedAny) notices.push('Some save fields were out of range and were repaired.');
    if (quarantined > 0 || repairedAny || this.slots.length !== collection.slots.length) {
      this.writeCollection();
    }
    return { slots: this.slots, notice: notices.length ? notices.join(' ') : null, persistent: this.persistent };
  }

  private slotName(id: string): string {
    const index = Number(id.replace('slot-', '')) - 1;
    return `UNIVERSE ${ROMAN[index] ?? index + 1}`;
  }

  getSlots(): SaveSlot[] {
    if (!this.loaded) this.loadSlots();
    return this.slots;
  }

  getSlot(id: string): SaveSlot | null {
    return this.getSlots().find((s) => s.id === id) ?? null;
  }

  latestSlot(): SaveSlot | null {
    const sorted = [...this.getSlots()].sort((a, b) => b.updatedAt - a.updatedAt);
    return sorted[0] ?? null;
  }

  nextFreeSlotId(): string | null {
    for (let i = 1; i <= MAX_SLOTS; i++) {
      const id = `slot-${i}`;
      if (!this.slots.some((s) => s.id === id)) return id;
    }
    return null;
  }

  /**
   * Save to a specific slot id. Creates the slot if it is empty, overwrites
   * it if it exists. Used by the pause-menu save picker.
   */
  writeSlot(slotId: string, data: SaveData): SaveOutcome {
    this.getSlots();
    if (!/^slot-[1-3]$/.test(slotId)) return { ok: false, error: 'Unknown save slot.' };
    const existing = this.slots.find((s) => s.id === slotId);
    if (existing) return this.overwriteSlot(slotId, data);
    if (this.slots.length >= MAX_SLOTS) return { ok: false, error: 'All save slots are in use.' };
    const now = Date.now();
    const slot: SaveSlot = { id: slotId, name: this.slotName(slotId), createdAt: now, updatedAt: now, data };
    this.slots.push(slot);
    this.slots.sort((a, b) => a.createdAt - b.createdAt);
    if (!this.writeCollection()) {
      this.slots = this.slots.filter((s) => s.id !== slotId);
      return { ok: false, error: 'The save could not be written. Browser storage may be full.' };
    }
    return { ok: true, slot };
  }

  /** Create a new slot for a fresh universe. Fails when all slots are full. */
  createSlot(data: SaveData): SaveOutcome {
    this.getSlots();
    const id = this.nextFreeSlotId();
    if (!id) {
      return { ok: false, error: `All ${MAX_SLOTS} save slots are in use. Delete a slot in LOAD UNIVERSE first.` };
    }
    const now = Date.now();
    const slot: SaveSlot = { id, name: this.slotName(id), createdAt: now, updatedAt: now, data };
    this.slots.push(slot);
    this.slots.sort((a, b) => a.createdAt - b.createdAt);
    if (!this.writeCollection()) {
      this.slots = this.slots.filter((s) => s.id !== id);
      return { ok: false, error: 'The save could not be written. Browser storage may be full.' };
    }
    return { ok: true, slot };
  }

  /** Overwrite an existing slot with the given state. */
  overwriteSlot(slotId: string, data: SaveData): SaveOutcome {
    this.getSlots();
    const slot = this.slots.find((s) => s.id === slotId);
    if (!slot) return { ok: false, error: 'That save slot no longer exists.' };
    const previous = slot.data;
    const previousUpdated = slot.updatedAt;
    slot.data = data;
    slot.updatedAt = Date.now();
    if (!this.writeCollection()) {
      slot.data = previous;
      slot.updatedAt = previousUpdated;
      return { ok: false, error: 'The save could not be written. Browser storage may be full.' };
    }
    return { ok: true, slot };
  }

  deleteSlot(slotId: string): boolean {
    this.getSlots();
    const idx = this.slots.findIndex((s) => s.id === slotId);
    if (idx < 0) return false;
    const removed = this.slots[idx];
    this.slots.splice(idx, 1);
    if (!this.writeCollection()) {
      this.slots.splice(idx, 0, removed);
      return false;
    }
    return true;
  }

  /** Validate an imported/parsed save (used for tests and recovery checks). */
  validateSave(data: unknown): SaveData | null {
    const result = validateSaveData(data, 'slot-1');
    return result ? result.data : null;
  }

  loadPreferences(): PrefsLoadResult {
    const raw = this.storage.getItem(PREFS_KEY);
    const defaults = defaultPreferences();
    if (raw === null) return { prefs: defaults, notice: null };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) throw new Error('bad preferences');
      return { prefs: validatePreferences(parsed, defaults), notice: null };
    } catch {
      this.backup(raw, 'invalid preferences');
      return {
        prefs: defaults,
        notice: 'Preferences could not be read. Defaults were restored; the old data is in a backup.',
      };
    }
  }

  savePreferences(prefs: Preferences): boolean {
    try {
      this.storage.setItem(PREFS_KEY, JSON.stringify(prefs));
      return true;
    } catch {
      return false;
    }
  }
}

function validatePreferences(raw: Record<string, unknown>, defaults: Preferences): Preferences {
  const bindings: KeyBindings = { ...DEFAULT_BINDINGS };
  const rawBindings = isRecord(raw.bindings) ? raw.bindings : {};
  for (const name of Object.keys(DEFAULT_BINDINGS) as BindingName[]) {
    const code = rawBindings[name];
    if (isStr(code) && code.length > 0 && code.length <= 24) bindings[name] = code;
  }
  void BINDING_LABELS;
  return {
    quality: QUALITIES.includes(raw.quality as QualitySetting) ? (raw.quality as QualitySetting) : defaults.quality,
    sensitivity: isNum(raw.sensitivity) ? clamp(raw.sensitivity, 0.15, 3.5) : defaults.sensitivity,
    fov: isNum(raw.fov) ? clamp(Math.round(raw.fov), 60, 105) : defaults.fov,
    masterVolume: isNum(raw.masterVolume) ? clamp(raw.masterVolume, 0, 1) : defaults.masterVolume,
    ambientVolume: isNum(raw.ambientVolume) ? clamp(raw.ambientVolume, 0, 1) : defaults.ambientVolume,
    sfxVolume: isNum(raw.sfxVolume) ? clamp(raw.sfxVolume, 0, 1) : defaults.sfxVolume,
    muted: typeof raw.muted === 'boolean' ? raw.muted : defaults.muted,
    invertY: typeof raw.invertY === 'boolean' ? raw.invertY : defaults.invertY,
    bindings,
    seenIntro: typeof raw.seenIntro === 'boolean' ? raw.seenIntro : defaults.seenIntro,
  };
}

interface ValidationResult {
  data: SaveData;
  repaired: boolean;
}

function validateSaveData(input: unknown, _slotId: string): ValidationResult | null {
  if (!isRecord(input)) return null;
  if (input.version !== 1) return null;
  const repaired = { value: false };
  const seed = isStr(input.seed) && sanitizeSeed(input.seed).length >= 1 ? sanitizeSeed(input.seed) : 'VOID-0000';
  if (!isStr(input.seed) || sanitizeSeed(input.seed).length < 1) repaired.value = true;

  const rawConfig = isRecord(input.config) ? input.config : {};
  if (!isRecord(input.config)) repaired.value = true;
  const config: GeneratorConfig = {
    seed,
    preset: PRESETS.includes(rawConfig.preset as WorldPreset) ? (rawConfig.preset as WorldPreset) : 'monolith',
    structureDensity: numOr(rawConfig.structureDensity, 1, 0.5, 1.5, repaired),
    anomalyFrequency: numOr(rawConfig.anomalyFrequency, 1, 0.5, 1.5, repaired),
    driftSpeed: numOr(rawConfig.driftSpeed, 1, 0.2, 2, repaired),
    matterDensity: numOr(rawConfig.matterDensity, 1, 0.5, 1.5, repaired),
  };

  let dimension = 0 as DimensionId;
  if (isNum(input.dimension) && DIMENSION_IDS.includes(input.dimension as DimensionId)) {
    dimension = input.dimension as DimensionId;
  } else repaired.value = true;

  let position: [number, number, number] = dimension === 0 ? [0, 0, 10] : [0, 0, 11.5];
  if (Array.isArray(input.position) && input.position.length === 3 && input.position.every(isNum)) {
    const [x, y, z] = input.position as [number, number, number];
    const radial = Math.hypot(x, z);
    if (radial <= 47 && y > -20 && y < 40) position = [x, y, z];
    else repaired.value = true;
  } else repaired.value = true;

  let yaw = isNum(input.yaw) ? input.yaw : 0;
  if (!isNum(input.yaw)) repaired.value = true;
  yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  let pitch = numOr(input.pitch, 0, -1.48, 1.48, repaired);

  const maxEnergy = numOr(input.maxEnergy, 100, 100, 300, repaired);
  const energy = numOr(input.energy, 65, 0, maxEnergy, repaired);
  const selectedAbility = ABILITIES.includes(input.selectedAbility as AbilityId) ? (input.selectedAbility as AbilityId) : 'gravity';
  if (selectedAbility !== input.selectedAbility) repaired.value = true;
  const gravityMode = MODES.includes(input.gravityMode as GravityMode) ? (input.gravityMode as GravityMode) : 'attract';
  if (gravityMode !== input.gravityMode) repaired.value = true;
  const strength = numOr(input.strength, 26, 10, 60, repaired);
  const radius = numOr(input.radius, 10, 4, 22, repaired);

  const rawProg = isRecord(input.progression) ? input.progression : {};
  if (!isRecord(input.progression)) repaired.value = true;
  const unlockedAbilities = stringArray(rawProg.unlockedAbilities, repaired).filter((a): a is AbilityId => ABILITIES.includes(a as AbilityId));
  const unlockedModes = stringArray(rawProg.unlockedModes, repaired).filter((m): m is GravityMode => MODES.includes(m as GravityMode));
  if (!unlockedAbilities.includes('gravity')) unlockedAbilities.unshift('gravity');
  if (!unlockedAbilities.includes('harvest')) unlockedAbilities.push('harvest');
  if (!unlockedModes.includes('attract')) unlockedModes.unshift('attract');
  if (!unlockedModes.includes('repel')) unlockedModes.push('repel');

  const rawStats = isRecord(rawProg.stats) ? rawProg.stats : {};
  const baseStats = defaultStats();
  const numericStat = (key: keyof Omit<StatsData, 'dimensionsVisited' | 'abilitiesUsed'>, min = 0, max = 1e9): number => {
    const v = rawStats[key];
    if (!isNum(v)) {
      if (v !== undefined) repaired.value = true;
      return baseStats[key];
    }
    return clamp(v, min, max);
  };
  const visited: DimensionId[] = [];
  if (Array.isArray(rawStats.dimensionsVisited)) {
    for (const d of rawStats.dimensionsVisited) {
      if (isNum(d) && DIMENSION_IDS.includes(d as DimensionId) && !visited.includes(d as DimensionId)) visited.push(d as DimensionId);
    }
  } else repaired.value = true;
  if (!visited.includes(0)) visited.unshift(0);
  if (!visited.includes(dimension)) visited.push(dimension);
  const rawAbilitiesUsed = isRecord(rawStats.abilitiesUsed) ? rawStats.abilitiesUsed : {};
  const abilitiesUsed: Record<AbilityId, number> = { gravity: 0, harvest: 0, forge: 0, disrupt: 0 };
  for (const a of ABILITIES) abilitiesUsed[a] = isNum(rawAbilitiesUsed[a]) ? Math.max(0, rawAbilitiesUsed[a] as number) : 0;
  const stats: StatsData = {
    motesCollected: numericStat('motesCollected'),
    matterSpawned: numericStat('matterSpawned'),
    matterDestroyed: numericStat('matterDestroyed'),
    matterTransformed: numericStat('matterTransformed'),
    gravitySeconds: numericStat('gravitySeconds'),
    portalsUsed: numericStat('portalsUsed'),
    distanceTraveled: numericStat('distanceTraveled'),
    playSeconds: numericStat('playSeconds'),
    dimensionsVisited: visited,
    abilitiesUsed,
  };
  const insight = numOr(rawProg.insight, 0, 0, 1e6, repaired);
  const progression: ProgressionData = {
    unlockedAbilities,
    unlockedModes,
    discoveries: stringArray(rawProg.discoveries, repaired),
    achievements: stringArray(rawProg.achievements, repaired),
    insight,
    stats,
  };

  const rawWorld = isRecord(input.worldStates) ? input.worldStates : {};
  if (!isRecord(input.worldStates)) repaired.value = true;
  const worldStates: Record<string, WorldState> = {};
  for (const dim of DIMENSION_IDS) {
    const key = worldKey(dim);
    const rawWs = isRecord(rawWorld[key]) ? (rawWorld[key] as Record<string, unknown>) : {};
    const ws: WorldState = emptyWorldState();
    ws.collected = stringArray(rawWs.collected, repaired);
    ws.destroyed = stringArray(rawWs.destroyed, repaired);
    ws.transformed = stringArray(rawWs.transformed, repaired);
    ws.visited = typeof rawWs.visited === 'boolean' ? rawWs.visited : false;
    if (Array.isArray(rawWs.forged)) {
      for (const rawF of rawWs.forged) {
        if (!isRecord(rawF) || !isStr(rawF.id) || !isNum(rawF.x) || !isNum(rawF.y) || !isNum(rawF.z)) {
          repaired.value = true;
          continue;
        }
        if (Math.hypot(rawF.x, rawF.z) > 40 || rawF.y < -30 || rawF.y > 40) {
          repaired.value = true;
          continue;
        }
        const rec: ForgedMatterRecord = {
          id: rawF.id,
          kind: isNum(rawF.kind) ? Math.abs(Math.floor(rawF.kind)) % 3 : 0,
          x: rawF.x,
          y: rawF.y,
          z: rawF.z,
          vx: isNum(rawF.vx) ? rawF.vx : 0,
          vy: isNum(rawF.vy) ? rawF.vy : 0,
          vz: isNum(rawF.vz) ? rawF.vz : 0,
          state: rawF.state === 'resonant' ? 'resonant' : 'dormant',
          scale: isNum(rawF.scale) ? clamp(rawF.scale, 0.5, 2.2) : 1,
        };
        ws.forged.push(rec);
      }
    }
    worldStates[key] = ws;
  }

  const savedAt = isNum(input.savedAt) && input.savedAt > 0 ? input.savedAt : Date.now();
  if (!isNum(input.savedAt)) repaired.value = true;
  const playSeconds = isNum(input.playSeconds) ? Math.max(0, input.playSeconds) : 0;
  void rawProg;
  void pitch;
  return {
    data: {
      version: SAVE_VERSION,
      seed,
      config,
      dimension,
      position,
      yaw,
      pitch,
      energy,
      maxEnergy,
      selectedAbility,
      gravityMode,
      strength,
      radius,
      progression,
      worldStates,
      playSeconds,
      savedAt,
    },
    repaired: repaired.value,
  };
}

/** Builds SaveData from live state, syncing live matter records first. */
export function snapshotState(state: GameState, forged?: ForgedMatterRecord[]): SaveData {
  if (forged) {
    state.worldState(state.dimension).forged = forged;
  }
  return state.toSaveData();
}

export function printSaveSummary(slot: SaveSlot): string {
  const preset = PRESET_LABELS[slot.data.config.preset];
  return `${slot.name} — ${slot.data.seed} · ${preset}`;
}
