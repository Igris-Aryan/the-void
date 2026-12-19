import * as THREE from 'three';
import type { AbilityId, GameState, GravityMode } from '../core/GameState';
import { clamp } from '../core/GameState';
import type { EventSystem, GameEvents } from '../core/EventSystem';
import {
  GRAVITY_RADIUS_MAX,
  GRAVITY_RADIUS_MIN,
  GRAVITY_STRENGTH_MAX,
  GRAVITY_STRENGTH_MIN,
  type GravitySystem,
} from '../physics/GravitySystem';
import type { MatterSystem } from '../physics/MatterSystem';
import type { PhysicsWorld, RayHit } from '../physics/PhysicsWorld';
import type { CameraController } from '../player/CameraController';
import type { ProgressionManager } from './ProgressionManager';

export const GRAVITY_DRAIN = 5;
export const FORGE_COST = 18;
export const DISRUPT_COST = 16;
export const HARVEST_RANGE = 13;
export const DISRUPT_RANGE = 20;

export const ABILITY_ORDER: AbilityId[] = ['gravity', 'harvest', 'forge', 'disrupt'];
export const MODE_ORDER: GravityMode[] = ['attract', 'repel', 'orbit'];

export interface AbilityInfo {
  name: string;
  code: string;
  description: string;
  cost: string;
}

export const ABILITY_INFO: Record<AbilityId, AbilityInfo> = {
  gravity: {
    name: 'GRAVITY WELL',
    code: 'G-01',
    description: 'Hold to shape nearby matter. Attract, repel or orbit.',
    cost: '5 energy / s',
  },
  harvest: {
    name: 'HARVEST',
    code: 'H-02',
    description: 'Draw resonance motes into your energy reserve.',
    cost: 'no cost',
  },
  forge: {
    name: 'FORGE',
    code: 'F-03',
    description: 'Condense new matter at the aimed point.',
    cost: '18 energy',
  },
  disrupt: {
    name: 'DISRUPT',
    code: 'D-04',
    description: 'Shatter aimed matter into loose motes.',
    cost: '16 energy',
  },
};

export const MODE_INFO: Record<GravityMode, { name: string; description: string }> = {
  attract: { name: 'ATTRACT', description: 'Pull matter toward the field centre.' },
  repel: { name: 'REPEL', description: 'Push matter away from the field centre.' },
  orbit: { name: 'ORBIT', description: 'Steer matter into a stable orbit.' },
};

interface AbilityDeps {
  state: GameState;
  events: EventSystem<GameEvents>;
  gravity: GravitySystem;
  physics: PhysicsWorld;
  matter: MatterSystem;
  camera: THREE.PerspectiveCamera;
  rig: CameraController;
  progression: ProgressionManager;
}

/**
 * Player abilities: gravity well (attract/repel/orbit), harvest, forge and
 * disrupt. Each has a real physical or resource effect; all feedback is
 * emitted as events so audio, HUD and particles stay decoupled.
 */
export class AbilityManager {
  useHeld = false;
  private cooldown = 0;
  private harvestCooldown = 0;
  private lastHarvestTarget = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly spawnPoint = new THREE.Vector3();
  private readonly hit: RayHit = { distance: 0, point: new THREE.Vector3(), normal: new THREE.Vector3() };
  private readonly rayHitNormal = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();
  private readonly center = new THREE.Vector2(0, 0);
  private lastWholeEnergy = 0;
  private noEnergyNotifyAt = 0;

  constructor(private readonly deps: AbilityDeps) {
    this.lastWholeEnergy = Math.floor(deps.state.energy);
  }

  private get state(): GameState {
    return this.deps.state;
  }

  /** Refresh after a dimension load or save load. */
  onWorldChanged(): void {
    this.useHeld = false;
    this.cooldown = 0;
    this.harvestCooldown = 0;
    this.deps.gravity.setField(false);
    this.lastWholeEnergy = Math.floor(this.state.energy);
    if (!this.state.hasAbility(this.state.selectedAbility)) {
      this.state.selectedAbility = 'gravity';
    }
    if (!this.state.hasMode(this.state.gravityMode)) {
      this.state.gravityMode = 'attract';
    }
    this.deps.gravity.fieldMode = this.state.gravityMode;
    this.deps.gravity.fieldStrength = this.state.strength;
    this.deps.gravity.fieldRadius = this.state.radius;
    this.emitGravity(false);
  }

  selectAbility(ability: AbilityId): void {
    if (!this.state.hasAbility(ability)) {
      this.deps.events.emit('ability:feedback', { text: `${ABILITY_INFO[ability].name} IS LOCKED`, ok: false });
      this.deps.events.emit('sfx', { name: 'deny' });
      return;
    }
    if (this.state.selectedAbility === ability) return;
    const wasField = this.useHeld && this.state.selectedAbility === 'gravity';
    this.useHeld = false;
    if (wasField) this.stopField();
    this.state.selectedAbility = ability;
    this.cooldown = 0;
    this.harvestCooldown = 0;
    this.deps.events.emit('ability:selected', { ability });
    this.deps.events.emit('sfx', { name: 'ui' });
  }

  cycleAbility(direction = 1): void {
    const available = ABILITY_ORDER.filter((a) => this.state.hasAbility(a));
    if (available.length === 0) return;
    const idx = available.indexOf(this.state.selectedAbility);
    const next = available[(idx + direction + available.length * 2) % available.length];
    this.selectAbility(next);
  }

  cycleMode(): void {
    const available = MODE_ORDER.filter((m) => this.state.hasMode(m));
    if (available.length === 0) return;
    const idx = available.indexOf(this.state.gravityMode);
    const next = available[(idx + 1) % available.length];
    this.state.gravityMode = next;
    this.deps.gravity.fieldMode = next;
    this.emitGravity(this.deps.gravity.fieldActive);
    this.deps.events.emit('sfx', { name: 'ui' });
  }

  adjustStrength(delta: number): void {
    const next = clamp(Math.round(this.state.strength + delta), GRAVITY_STRENGTH_MIN, GRAVITY_STRENGTH_MAX);
    if (next === this.state.strength) return;
    this.state.strength = next;
    this.deps.gravity.fieldStrength = next;
    this.emitGravity(this.deps.gravity.fieldActive);
    this.deps.events.emit('sfx', { name: 'ui', intensity: 0.5 });
  }

  adjustRadius(delta: number): void {
    const next = clamp(Math.round(this.state.radius + delta), GRAVITY_RADIUS_MIN, GRAVITY_RADIUS_MAX);
    if (next === this.state.radius) return;
    this.state.radius = next;
    this.deps.gravity.fieldRadius = next;
    this.emitGravity(this.deps.gravity.fieldActive);
    this.deps.events.emit('sfx', { name: 'ui', intensity: 0.5 });
  }

  private emitGravity(active: boolean): void {
    this.deps.events.emit('gravity:changed', {
      mode: this.state.gravityMode,
      strength: this.state.strength,
      radius: this.state.radius,
      active,
    });
  }

  private deny(text: string, sound: 'deny' | 'harvestEmpty' = 'deny'): void {
    this.deps.events.emit('ability:feedback', { text, ok: false });
    this.deps.events.emit('sfx', { name: sound });
  }

  private stopField(): void {
    const gravity = this.deps.gravity;
    if (!gravity.fieldActive) return;
    gravity.setField(false);
    this.deps.events.emit('gravity:field', { active: false });
    this.deps.events.emit('sfx', { name: 'gravityStop' });
    this.notifyEnergyIfChanged(true);
  }

  /** Mouse press / ability button down. */
  beginUse(): void {
    const ability = this.state.selectedAbility;
    this.useHeld = true;
    if (ability === 'gravity') {
      const gravity = this.deps.gravity;
      if (this.state.energy <= 0.4) {
        this.useHeld = false;
        this.deny('ENERGY DEPLETED');
        return;
      }
      gravity.fieldMode = this.state.gravityMode;
      gravity.fieldStrength = this.state.strength;
      gravity.fieldRadius = this.state.radius;
      gravity.setField(true);
      this.lastWholeEnergy = Math.floor(this.state.energy);
      this.state.progression.stats.abilitiesUsed.gravity++;
      this.deps.events.emit('gravity:field', { active: true });
      this.emitGravity(true);
      this.deps.events.emit('sfx', { name: 'gravityStart' });
    } else if (ability === 'harvest') {
      this.harvestCooldown = 0;
      this.performHarvest();
    } else if (ability === 'forge') {
      this.performForge();
    } else if (ability === 'disrupt') {
      this.performDisrupt();
    }
  }

  endUse(): void {
    this.useHeld = false;
    if (this.state.selectedAbility === 'gravity' || this.deps.gravity.fieldActive) {
      this.stopField();
    }
  }

  get isGravityActive(): boolean {
    return this.deps.gravity.fieldActive;
  }

  private computeForward(): void {
    this.raycaster.setFromCamera(this.center, this.deps.camera);
    this.forward.copy(this.raycaster.ray.direction);
  }

  private aimPoint(maxDist: number, out: THREE.Vector3): THREE.Vector3 {
    this.computeForward();
    if (this.deps.physics.raycast(this.deps.camera.position, this.forward, maxDist, this.hit)) {
      out.copy(this.hit.point);
      this.rayHitNormal.copy(this.hit.normal);
    } else {
      out.copy(this.deps.camera.position).addScaledVector(this.forward, Math.min(maxDist, 16));
      this.rayHitNormal.set(0, 1, 0);
    }
    return out;
  }

  update(dt: number): void {
    this.computeForward();
    this.deps.matter.setCollectPoint(
      this.deps.camera.position.x + this.forward.x * 0.55,
      this.deps.camera.position.y - 0.22 + this.forward.y * 0.55,
      this.deps.camera.position.z + this.forward.z * 0.55,
    );
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.harvestCooldown > 0) this.harvestCooldown = Math.max(0, this.harvestCooldown - dt);

    const gravity = this.deps.gravity;
    if (this.useHeld && this.state.selectedAbility === 'gravity') {
      if (this.state.energy <= 0.02) {
        this.useHeld = false;
        this.stopField();
        this.deny('ENERGY DEPLETED', 'harvestEmpty');
        return;
      }
      const target = this.aimPoint(24, this.point);
      const camera = this.deps.camera;
      // keep the field centre within a useful distance and not behind the player
      const dx = target.x - camera.position.x;
      const dy = target.y - camera.position.y;
      const dz = target.z - camera.position.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 24) {
        target.set(camera.position.x + (dx / dist) * 24, camera.position.y + (dy / dist) * 24, camera.position.z + (dz / dist) * 24);
      }
      if (target.y < 0.05) target.y = 0.05;
      gravity.fieldMode = this.state.gravityMode;
      gravity.fieldStrength = this.state.strength;
      gravity.fieldRadius = this.state.radius;
      gravity.setField(true, target);
      const drain = Math.min(this.state.energy, GRAVITY_DRAIN * dt);
      this.deps.progression.spendEnergy(drain, true);
      this.state.progression.stats.gravitySeconds += dt;
      this.notifyEnergyIfChanged(false);
    } else if (this.useHeld && this.state.selectedAbility === 'harvest') {
      if (this.harvestCooldown <= 0) this.performHarvest();
    }
  }

  private notifyEnergyIfChanged(force: boolean): void {
    const whole = Math.floor(this.state.energy + 0.0001);
    if (force || whole !== this.lastWholeEnergy) {
      this.lastWholeEnergy = whole;
      this.deps.progression.notifyEnergy();
    }
  }

  private performHarvest(): void {
    this.computeForward();
    const camera = this.deps.camera;
    const target = this.deps.matter.harvest(camera.position, this.forward, HARVEST_RANGE);
    if (target) {
      this.lastHarvestTarget.copy(target);
      this.harvestCooldown = 0.24;
      this.state.progression.stats.abilitiesUsed.harvest++;
      this.deps.events.emit('sfx', { name: 'harvestStart' });
    } else {
      if (this.harvestCooldown <= 0) {
        this.harvestCooldown = 0.35;
        this.deps.events.emit('sfx', { name: 'harvestEmpty' });
        this.deps.events.emit('ability:feedback', { text: 'NO MOTES IN RANGE', ok: false });
      }
    }
  }

  private performForge(): void {
    if (this.cooldown > 0) return;
    if (!this.deps.progression.canAfford(FORGE_COST)) {
      this.cooldown = 0.25;
      this.deny('INSUFFICIENT ENERGY — FORGE NEEDS 18');
      return;
    }
    const aim = this.aimPoint(22, this.spawnPoint);
    if (this.rayHitNormal.y > 0.5) aim.addScaledVector(this.rayHitNormal, 1.05);
    else if (this.rayHitNormal.lengthSq() > 0.1) aim.addScaledVector(this.rayHitNormal, 0.8);
    // stay within the matter sector
    const radial = Math.hypot(aim.x, aim.z);
    if (radial > 25) {
      aim.x *= 25 / radial;
      aim.z *= 25 / radial;
    }
    if (aim.y < 1.3) aim.y = 1.3;
    const kind = (this.state.progression.stats.matterSpawned + 2) % 3;
    const body = this.deps.matter.spawnForged(aim, kind);
    if (!body) {
      this.cooldown = 0.3;
      this.deny('MATTER FIELD SATURATED');
      return;
    }
    this.deps.progression.spendEnergy(FORGE_COST);
    this.state.progression.stats.matterSpawned++;
    this.state.progression.stats.abilitiesUsed.forge++;
    this.cooldown = 0.45;
    this.deps.events.emit('matter:forged', { id: body.id, position: body.position, kind: body.kind });
    this.deps.events.emit('sfx', { name: 'forge' });
    this.deps.events.emit('ability:feedback', { text: 'MATTER FORGED  −18', ok: true });
  }

  private performDisrupt(): void {
    if (this.cooldown > 0) return;
    this.raycaster.setFromCamera(this.center, this.deps.camera);
    this.raycaster.far = DISRUPT_RANGE + 2;
    const body = this.deps.matter.raycastBody(this.raycaster);
    if (!body || this.deps.matter.lastRayDistance > DISRUPT_RANGE) {
      this.cooldown = 0.25;
      this.deny('NO MATTER IN SIGHT', 'harvestEmpty');
      return;
    }
    if (!this.deps.progression.canAfford(DISRUPT_COST)) {
      this.cooldown = 0.25;
      this.deny('INSUFFICIENT ENERGY — DISRUPT NEEDS 16');
      return;
    }
    this.deps.progression.spendEnergy(DISRUPT_COST);
    this.state.progression.stats.matterDestroyed++;
    this.state.progression.stats.abilitiesUsed.disrupt++;
    this.cooldown = 0.45;
    this.deps.matter.disrupt(body);
  }
}
