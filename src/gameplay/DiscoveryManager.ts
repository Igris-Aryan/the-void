import type { DimensionId, GameState, GeneratorConfig } from '../core/GameState';
import { DIMENSIONS } from '../world/DimensionConfigs';
import { anomalyCountFor } from '../world/UniverseGenerator';

export type DiscoveryCategory = 'origin' | 'landmark' | 'anomaly' | 'gate';

export interface DiscoveryDef {
  id: string;
  title: string;
  category: DiscoveryCategory;
  dimension: DimensionId;
  subtitle: string;
  lore: string;
  fragment: boolean;
  insight: number;
  energy: number;
  hidden?: boolean;
}

interface LoreEntry {
  title: string;
  subtitle: string;
  lore: string;
  fragment?: boolean;
  hidden?: boolean;
}

const CORE_DEF: DiscoveryDef = {
  id: 'core:0',
  title: 'The First Constant',
  category: 'origin',
  dimension: 0,
  subtitle: 'Origin fragment I',
  lore: 'No civilization built this place. The first constant was a pressure in the dark: a single point that refused to be nothing. Around it, the universe learned to measure itself.',
  fragment: true,
  insight: 2,
  energy: 12,
};

const LANDMARKS: Record<number, LoreEntry> = {
  1: {
    title: 'The Ash Reliquary',
    subtitle: 'Crimson Reach — landmark',
    lore: 'They tested heat first. Not fire — attention. The ember in the reliquary does not burn. It waits to see who is looking. When you look away, it is still looking.',
    fragment: true,
  },
  2: {
    title: 'The Fold',
    subtitle: 'Violet Lattice — landmark',
    lore: 'They folded distance into rooms. Walk them, and you walk through the decisions that made you. The frame holds nothing. That is how you know it is working.',
    fragment: true,
  },
  3: {
    title: 'The Frozen Choir',
    subtitle: 'Cyan Fold — landmark',
    lore: 'The last experiment was silence. It is still running. You are the instrument that reads it. The Choir does not sing. It keeps time for something that has not happened yet.',
    fragment: true,
  },
};

const ANOMALY_LORE: Record<DimensionId, LoreEntry[]> = {
  0: [
    {
      title: 'Echo — The Question',
      subtitle: 'Threshold anomaly',
      lore: 'The lattice remembers a question asked before language: what remains when a universe is asked to hold still? You are part of the remaining.',
      fragment: true,
    },
    {
      title: 'Echo — Held Breath',
      subtitle: 'Hidden Threshold anomaly',
      lore: 'Nothing here was abandoned. Every instrument is warm. The builders left the experiment running and removed themselves from the result.',
      hidden: true,
    },
    {
      title: 'Echo — Second Constant',
      subtitle: 'Threshold anomaly',
      lore: 'Gravity was not discovered here. It was written. Every gate is a different answer to the same line.',
    },
    {
      title: 'Echo — Observer Trace',
      subtitle: 'Hidden Threshold anomaly',
      lore: 'The field responds to attention before it responds to force. You were expected, but not named.',
      hidden: true,
    },
  ],
  1: [
    {
      title: 'Ember Record — Attention',
      subtitle: 'Crimson Reach anomaly',
      lore: 'A star is a thought that did not finish. The Reach keeps its unfinished thoughts close to the surface, where they can still be seen.',
    },
    {
      title: 'Ember Record — Trial',
      subtitle: 'Hidden Crimson Reach anomaly',
      lore: 'They tested heat first, not to destroy the sample, but to see whether it would choose to change. Some of it did.',
      hidden: true,
      fragment: true,
    },
    {
      title: 'Ember Record — Refusal',
      subtitle: 'Crimson Reach anomaly',
      lore: 'Matter that orbits a field for long enough begins to answer it. Watch it turn bright. That brightness is not energy. It is agreement.',
    },
    {
      title: 'Ember Record — Ash Archive',
      subtitle: 'Hidden Crimson Reach anomaly',
      lore: 'Ash is what remains when a question is answered too quickly. The Reach is an archive of those answers.',
      hidden: true,
    },
  ],
  2: [
    {
      title: 'Lattice Record — Rooms',
      subtitle: 'Violet Lattice anomaly',
      lore: 'Low gravity is not mercy. It is room to make a mistake slowly enough to watch it happen. The builders valued observation over speed.',
    },
    {
      title: 'Lattice Record — Borrowed Distance',
      subtitle: 'Hidden Violet Lattice anomaly',
      lore: 'A gate does not shorten the road. It borrows distance from another place and never returns it. Each crossing leaves a small absence behind.',
      hidden: true,
      fragment: true,
    },
    {
      title: 'Lattice Record — Frame',
      subtitle: 'Violet Lattice anomaly',
      lore: 'Open frames are drawn so that what is missing can be measured. You are inside one now.',
    },
    {
      title: 'Lattice Record — Iteration',
      subtitle: 'Hidden Violet Lattice anomaly',
      lore: 'The universe was revised in place. Old supports were left standing. Some of them still carry weight.',
      hidden: true,
    },
  ],
  3: [
    {
      title: 'Choir Record — Silence',
      subtitle: 'Cyan Fold anomaly',
      lore: 'Heavy things fall quickly here. Silence was made heavy on purpose, so it could not be lifted easily.',
    },
    {
      title: 'Choir Record — Instrument',
      subtitle: 'Hidden Cyan Fold anomaly',
      lore: 'The Fold has no priests and no audience. It has an instrument. It has been waiting for a player.',
      hidden: true,
      fragment: true,
    },
    {
      title: 'Choir Record — Cold',
      subtitle: 'Cyan Fold anomaly',
      lore: 'Crystal is only a rule that holds its shape under pressure. Every law in this place is the same kind of thing.',
    },
    {
      title: 'Choir Record — Final Note',
      subtitle: 'Hidden Cyan Fold anomaly',
      lore: 'The experiment was never meant to produce an answer. It was meant to produce someone who could ask a better question.',
      hidden: true,
    },
  ],
};

const GATE_LORE: Record<number, { title: string; lore: string; subtitle: string; fragment?: boolean }> = {
  1: {
    title: 'Threshold Breach — Crimson Reach',
    subtitle: 'First crossing',
    lore: 'The gate does not move you. It moves the distance between you and what you were. Crimson Reach is the first question, still warm.',
    fragment: true,
  },
  2: {
    title: 'Threshold Breach — Violet Lattice',
    subtitle: 'First crossing',
    lore: 'The Lattice is a decision made visible. Every frame is an argument that has not finished. You cross it sideways.',
  },
  3: {
    title: 'Threshold Breach — Cyan Fold',
    subtitle: 'First crossing',
    lore: 'The Fold is the last page of the experiment. It is cold because nothing after it needed warmth.',
  },
};

/** Discovery catalogue, lore fragments and journal queries. */
export class DiscoveryManager {
  constructor(private readonly state: GameState) {}

  isDiscovered(id: string): boolean {
    return this.state.progression.discoveries.includes(id);
  }

  getDef(id: string): DiscoveryDef | null {
    if (id === 'core:0') return CORE_DEF;
    if (id.startsWith('landmark:')) {
      const dim = Number(id.split(':')[1]) as DimensionId;
      const entry = LANDMARKS[dim];
      if (!entry) return null;
      return {
        id,
        title: entry.title,
        category: 'landmark',
        dimension: dim,
        subtitle: entry.subtitle,
        lore: entry.lore,
        fragment: entry.fragment === true,
        insight: 3,
        energy: 14,
      };
    }
    if (id.startsWith('gate:')) {
      const dim = Number(id.split(':')[1]) as DimensionId;
      const entry = GATE_LORE[dim];
      if (!entry) return null;
      return {
        id,
        title: entry.title,
        category: 'gate',
        dimension: dim,
        subtitle: entry.subtitle,
        lore: entry.lore,
        fragment: entry.fragment === true,
        insight: 1,
        energy: 8,
      };
    }
    if (id.startsWith('anomaly:')) {
      const parts = id.split(':');
      const dim = Number(parts[1]) as DimensionId;
      const index = Number(parts[2]);
      if (!Number.isFinite(dim) || !Number.isFinite(index) || index < 0) return null;
      const table = ANOMALY_LORE[dim] ?? ANOMALY_LORE[0];
      const entry = table[index] ?? {
        title: `Uncatalogued Signal ${index + 1}`,
        subtitle: `${DIMENSIONS[dim]?.name ?? 'Unknown'} anomaly`,
        lore: 'The signal resolves into a single held note. It does not translate. It waits for you to leave.',
      };
      return {
        id,
        title: entry.title,
        category: 'anomaly',
        dimension: dim,
        subtitle: entry.subtitle,
        lore: entry.lore,
        fragment: entry.fragment === true,
        insight: entry.hidden ? 3 : 2,
        energy: entry.hidden ? 10 : 8,
        hidden: entry.hidden,
      };
    }
    return null;
  }

  /** Record a discovery. Returns the definition only when it is new. */
  discover(id: string): DiscoveryDef | null {
    if (this.isDiscovered(id)) return null;
    const def = this.getDef(id);
    if (!def) return null;
    this.state.progression.discoveries.push(id);
    return def;
  }

  discoveredDefs(): DiscoveryDef[] {
    const out: DiscoveryDef[] = [];
    for (const id of this.state.progression.discoveries) {
      const def = this.getDef(id);
      if (def) out.push(def);
    }
    return out;
  }

  discoveredFragments(): DiscoveryDef[] {
    return this.discoveredDefs().filter((d) => d.fragment);
  }

  totalDiscoveries(config: GeneratorConfig): number {
    let total = 1 + 3 + 3; // core, remote landmarks, first-crossing gates
    for (const dim of [0, 1, 2, 3] as DimensionId[]) {
      total += anomalyCountFor(DIMENSIONS[dim], config);
    }
    return total;
  }

  /** Number of origin fragments that exist for this universe configuration. */
  totalFragments(config: GeneratorConfig): number {
    let total = 0;
    for (const dim of [0, 1, 2, 3] as DimensionId[]) {
      const def = DIMENSIONS[dim];
      const count = anomalyCountFor(def, config);
      for (let i = 0; i < count; i++) {
        if (this.getDef(`anomaly:${dim}:${i}`)?.fragment) total++;
      }
    }
    total += 1; // Origin Core
    total += 3; // landmark relics
    total += 3; // first crossings
    return total;
  }

  /** How many discoverable signals remain, per dimension. */
  unresolvedByDimension(config: GeneratorConfig): Array<{ dimension: DimensionId; name: string; remaining: number; total: number }> {
    const out: Array<{ dimension: DimensionId; name: string; remaining: number; total: number }> = [];
    for (const dim of [0, 1, 2, 3] as DimensionId[]) {
      const def = DIMENSIONS[dim];
      const anomalies = anomalyCountFor(def, config);
      const landmark = dim === 0 ? 1 : 1;
      const gate = dim === 0 ? 0 : 1;
      const total = anomalies + landmark + gate;
      let found = 0;
      for (const id of this.state.progression.discoveries) {
        const d = this.getDef(id);
        if (!d || d.dimension !== dim) continue;
        found++;
      }
      out.push({ dimension: dim, name: def.name, remaining: Math.max(0, total - found), total });
    }
    return out;
  }
}
