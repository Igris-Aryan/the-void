import type * as THREE from 'three';
import type {
  AbilityId,
  DimensionId,
  GamePhase,
  GravityMode,
  QualityLevel,
} from './GameState';

export type ToastKind = 'discovery' | 'info' | 'warn' | 'unlock' | 'system';

export type SfxName =
  | 'ui'
  | 'uiConfirm'
  | 'deny'
  | 'harvestStart'
  | 'harvestEmpty'
  | 'moteCollect'
  | 'gravityStart'
  | 'gravityStop'
  | 'forge'
  | 'disrupt'
  | 'transform'
  | 'portalCharge'
  | 'portalEnter'
  | 'discovery'
  | 'unlock'
  | 'event'
  | 'respawn'
  | 'footstep'
  | 'journal'
  | 'attune';

export interface InteractHint {
  text: string;
  sub?: string;
  visible: boolean;
}

export interface GameEvents {
  toast: { kind: ToastKind; title: string; detail?: string; duration?: number };
  sfx: { name: SfxName; intensity?: number };
  'energy:changed': { energy: number; max: number; delta: number };
  'ability:selected': { ability: AbilityId };
  'gravity:changed': { mode: GravityMode; strength: number; radius: number; active: boolean };
  'gravity:field': { active: boolean };
  'matter:transformed': { id: string; position: THREE.Vector3 };
  'matter:destroyed': { id: string; position: THREE.Vector3; kind: number; scale: number };
  'matter:forged': { id: string; position: THREE.Vector3; kind: number };
  'mote:collected': { gain: number; temporary: boolean; position: THREE.Vector3 };
  'mote:harvest': { active: boolean; point: THREE.Vector3 | null };
  'progress:changed': Record<string, never>;
  'interact:hint': InteractHint;
  'portal:progress': { progress: number; label: string; active: boolean };
  'portal:teleport': { to: DimensionId };
  'dimension:ready': { dimension: DimensionId };
  'discovery:added': { id: string };
  'phase:changed': { phase: GamePhase; prev: GamePhase };
  'quality:changed': { quality: QualityLevel };
  'save:changed': Record<string, never>;
  'prefs:changed': Record<string, never>;
  'player:respawn': Record<string, never>;
  'ability:unlocked': { ability?: AbilityId; mode?: GravityMode; title: string; detail: string };
  'ability:feedback': { text: string; ok: boolean };
  'environment:event': { title: string; detail: string; kind: string };
  'player:hit': Record<string, never>;
}

export type EventHandler<T> = (payload: T) => void;

/** Small typed event bus. Handlers are kept in insertion order. */
export class EventSystem<Events extends Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  private handlers = new Map<keyof Events, Set<EventHandler<never>>>();

  on<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as EventHandler<never>);
    return () => this.off(event, handler);
  }

  once<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): () => void {
    const wrapped: EventHandler<Events[K]> = (payload) => {
      this.off(event, wrapped);
      handler(payload);
    };
    return this.on(event, wrapped);
  }

  off<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): void {
    const set = this.handlers.get(event);
    if (!set) return;
    set.delete(handler as EventHandler<never>);
    if (set.size === 0) this.handlers.delete(event);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of Array.from(set)) {
      (handler as EventHandler<Events[K]>)(payload);
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}
