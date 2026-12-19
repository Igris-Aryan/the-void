import type { AbilityId, GameState, GravityMode } from '../core/GameState';
import type { EventSystem, GameEvents } from '../core/EventSystem';
import type { DiscoveryDef, DiscoveryManager } from './DiscoveryManager';

export interface AchievementDef {
  id: string;
  title: string;
  detail: string;
  test: (state: GameState, originCount: number, totalDiscoveries: number) => boolean;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: 'first_light',
    title: 'First Resonance',
    detail: 'Record your first discovery.',
    test: (s) => s.progression.discoveries.length >= 1,
  },
  {
    id: 'field_theorist',
    title: 'Field Theorist',
    detail: 'Hold a gravity field for 20 seconds in total.',
    test: (s) => s.progression.stats.gravitySeconds >= 20,
  },
  {
    id: 'geomancer',
    title: 'Resonance Smith',
    detail: 'Turn three pieces of matter resonant.',
    test: (s) => s.progression.stats.matterTransformed >= 3,
  },
  {
    id: 'architect',
    title: 'Architect of Small Things',
    detail: 'Forge three new pieces of matter.',
    test: (s) => s.progression.stats.matterSpawned >= 3,
  },
  {
    id: 'shatterer',
    title: 'Shatterpoint',
    detail: 'Disrupt three pieces of matter.',
    test: (s) => s.progression.stats.matterDestroyed >= 3,
  },
  {
    id: 'cartographer',
    title: 'Cartographer',
    detail: 'Visit three dimensions.',
    test: (s) => s.progression.stats.dimensionsVisited.length >= 3,
  },
  {
    id: 'horizon_walker',
    title: 'Horizon Walker',
    detail: 'Cross rifts three times.',
    test: (s) => s.progression.stats.portalsUsed >= 3,
  },
  {
    id: 'awakening',
    title: 'Awakening',
    detail: 'Unlock all four abilities.',
    test: (s) => s.progression.unlockedAbilities.length >= 4,
  },
  {
    id: 'listener',
    title: 'Listener',
    detail: 'Recover four origin fragments.',
    test: (_s, originCount) => originCount >= 4,
  },
  {
    id: 'witness',
    title: 'Witness',
    detail: 'Uncover most of the signals in this universe.',
    test: (s, _o, total) => total > 0 && s.progression.discoveries.length >= Math.ceil(total * 0.65),
  },
];

const ABILITY_UNLOCK_DETAIL: Record<string, { title: string; detail: string }> = {
  orbit: {
    title: 'ORBIT MODE UNLOCKED',
    detail: 'Cycle gravity modes to orbit matter around your field.',
  },
  forge: {
    title: 'FORGE UNLOCKED',
    detail: 'Condense new matter from energy at your aim point.',
  },
  disrupt: {
    title: 'DISRUPT UNLOCKED',
    detail: 'Shatter matter into loose, harvestable motes.',
  },
};

/**
 * Energy, ability unlocks, capacity upgrades, insight levels and achievements.
 * All persistent progress flows through this manager.
 */
export class ProgressionManager {
  constructor(
    private readonly state: GameState,
    private readonly events: EventSystem<GameEvents>,
    private readonly discoveries: DiscoveryManager,
  ) {}

  get energy(): number {
    return this.state.energy;
  }

  get maxEnergy(): number {
    return this.state.maxEnergy;
  }

  capacityFor(discoveryCount: number): number {
    return 100 + 25 * Math.min(4, Math.floor(discoveryCount / 2));
  }

  level(): number {
    return Math.min(9, 1 + Math.floor(this.state.progression.insight / 5));
  }

  /** Add energy, clamped to capacity. Returns the amount actually added. */
  addEnergy(amount: number): number {
    const before = this.state.energy;
    this.state.energy = Math.max(0, Math.min(this.state.maxEnergy, before + amount));
    const delta = this.state.energy - before;
    if (Math.abs(delta) > 1e-5) {
      this.events.emit('energy:changed', { energy: this.state.energy, max: this.state.maxEnergy, delta });
    }
    return delta;
  }

  canAfford(amount: number): boolean {
    return this.state.energy >= amount - 1e-6;
  }

  spendEnergy(amount: number, silent = false): boolean {
    if (amount < 0) return false;
    if (this.state.energy + 1e-6 < amount) return false;
    this.state.energy = Math.max(0, this.state.energy - amount);
    if (!silent) {
      this.events.emit('energy:changed', { energy: this.state.energy, max: this.state.maxEnergy, delta: -amount });
    }
    return true;
  }

  notifyEnergy(): void {
    this.events.emit('energy:changed', { energy: this.state.energy, max: this.state.maxEnergy, delta: 0 });
  }

  markVisited(dim: number): void {
    const visited = this.state.progression.stats.dimensionsVisited as number[];
    if (!visited.includes(dim)) visited.push(dim);
  }

  /**
   * Register a new discovery. Applies lore rewards, capacity upgrades and
   * unlock rules. Call only after DiscoveryManager.discover returned a def.
   */
  onDiscovery(def: DiscoveryDef): void {
    const prog = this.state.progression;
    prog.insight += def.insight;
    this.addEnergy(def.energy);
    this.applyCapacityUpgrade();
    this.evaluateUnlocks(true);
    this.checkAchievements();
    this.events.emit('progress:changed', {});
  }

  private applyCapacityUpgrade(): void {
    const next = this.capacityFor(this.state.progression.discoveries.length);
    if (next > this.state.maxEnergy) {
      const bonus = next - this.state.maxEnergy;
      this.state.maxEnergy = next;
      this.addEnergy(bonus);
      this.events.emit('toast', {
        kind: 'system',
        title: 'RESERVE EXPANDED',
        detail: `Energy capacity is now ${next}.`,
        duration: 3000,
      });
    }
  }

  private grantMode(mode: GravityMode, notify: boolean): boolean {
    const prog = this.state.progression;
    if (prog.unlockedModes.includes(mode)) return false;
    prog.unlockedModes.push(mode);
    this.announce('mode', mode, notify);
    return true;
  }

  private grantAbility(ability: AbilityId, notify: boolean): boolean {
    const prog = this.state.progression;
    if (prog.unlockedAbilities.includes(ability)) return false;
    prog.unlockedAbilities.push(ability);
    this.announce('ability', ability, notify);
    return true;
  }

  private announce(kind: 'mode' | 'ability', key: GravityMode | AbilityId, notify: boolean): void {
    const info = ABILITY_UNLOCK_DETAIL[key];
    if (kind === 'mode') {
      this.events.emit('ability:unlocked', { mode: key as GravityMode, title: info.title, detail: info.detail });
    } else {
      this.events.emit('ability:unlocked', { ability: key as AbilityId, title: info.title, detail: info.detail });
    }
    if (notify) {
      this.events.emit('toast', { kind: 'unlock', title: info.title, detail: info.detail, duration: 5200 });
    }
  }

  /** Re-evaluate unlock thresholds. With notify=false it is silent (load sync). */
  evaluateUnlocks(notify: boolean): void {
    const prog = this.state.progression;
    const count = prog.discoveries.length;
    if (prog.discoveries.includes('core:0')) this.grantMode('orbit', notify);
    if (count >= 3) this.grantAbility('forge', notify);
    if (count >= 5) this.grantAbility('disrupt', notify);
    if (notify) {
      // keep the selected ability valid even if saves were edited
      if (!prog.unlockedAbilities.includes(this.state.selectedAbility)) {
        this.state.selectedAbility = 'gravity';
      }
      if (!prog.unlockedModes.includes(this.state.gravityMode)) {
        this.state.gravityMode = 'attract';
      }
    }
  }

  checkAchievements(): void {
    const prog = this.state.progression;
    if (!prog.achievements) prog.achievements = [];
    const originCount = this.discoveries.discoveredFragments().length;
    const total = this.discoveries.totalDiscoveries(this.state.config);
    let unlockedAny = false;
    for (const ach of ACHIEVEMENTS) {
      if (prog.achievements.includes(ach.id)) continue;
      if (!ach.test(this.state, originCount, total)) continue;
      prog.achievements.push(ach.id);
      unlockedAny = true;
      prog.insight += 1;
      this.events.emit('toast', {
        kind: 'unlock',
        title: `ACHIEVEMENT — ${ach.title.toUpperCase()}`,
        detail: `${ach.detail}  +1 insight`,
        duration: 4600,
      });
      this.events.emit('sfx', { name: 'unlock' });
    }
    if (unlockedAny) {
      this.events.emit('progress:changed', {});
    }
  }

  /** Called once when a game starts or a save loads. */
  initialize(): void {
    const prog = this.state.progression;
    if (!prog.unlockedAbilities.includes('gravity')) prog.unlockedAbilities.unshift('gravity');
    if (!prog.unlockedAbilities.includes('harvest')) prog.unlockedAbilities.push('harvest');
    if (!prog.unlockedModes.includes('attract')) prog.unlockedModes.unshift('attract');
    if (!prog.unlockedModes.includes('repel')) prog.unlockedModes.push('repel');
    this.evaluateUnlocks(false);
    const minCapacity = this.capacityFor(prog.discoveries.length);
    if (this.state.maxEnergy < minCapacity) this.state.maxEnergy = minCapacity;
    if (!prog.unlockedAbilities.includes(this.state.selectedAbility)) this.state.selectedAbility = 'gravity';
    if (!prog.unlockedModes.includes(this.state.gravityMode)) this.state.gravityMode = 'attract';
    this.state.energy = Math.max(0, Math.min(this.state.maxEnergy, this.state.energy));
    if (prog.insight < 0) prog.insight = 0;
  }
}
