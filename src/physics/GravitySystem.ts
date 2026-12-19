import * as THREE from 'three';
import type { GameEvents } from '../core/EventSystem';
import type { EventSystem } from '../core/EventSystem';
import type { GravityMode } from '../core/GameState';

/** Minimal body shape the gravity field can act on. */
export interface GravityBody {
  active: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  mass: number;
  radius: number;
  state: 'dormant' | 'resonant';
  inFieldTime: number;
}

export const GRAVITY_STRENGTH_MIN = 10;
export const GRAVITY_STRENGTH_MAX = 60;
export const GRAVITY_RADIUS_MIN = 4;
export const GRAVITY_RADIUS_MAX = 22;

/**
 * Owns the local gravity constant and the signature gravity field. The field
 * applies real accelerations to the bodies in range (attract, repel, orbit).
 */
export class GravitySystem {
  baseGravity = 20;
  currentGravity = 20;
  modifier = 1;
  private modifierTime = 0;
  private modifierLabel = '';

  fieldActive = false;
  fieldMode: GravityMode = 'attract';
  fieldStrength = 26;
  fieldRadius = 10;
  readonly fieldTarget = new THREE.Vector3();
  readonly fieldColor = new THREE.Color(0xff4058);

  constructor(private readonly events: EventSystem<GameEvents>) {}

  get modifierRemaining(): number {
    return this.modifierTime;
  }

  /** Clear tides and fields (used when loading a dimension or save). */
  reset(): void {
    this.modifier = 1;
    this.modifierTime = 0;
    this.modifierLabel = '';
    this.currentGravity = this.baseGravity;
    this.fieldActive = false;
  }

  setBase(gravity: number): void {
    this.baseGravity = gravity;
    this.currentGravity = gravity * this.modifier;
  }

  /** Environmental gravity tide. multiplier < 1 is lighter, > 1 is heavier. */
  applyTide(multiplier: number, duration: number, label: string): void {
    this.modifier = multiplier;
    this.modifierTime = duration;
    this.modifierLabel = label;
    this.currentGravity = this.baseGravity * this.modifier;
  }

  update(dt: number): void {
    if (this.modifierTime > 0) {
      this.modifierTime -= dt;
      if (this.modifierTime <= 0) {
        this.modifierTime = 0;
        this.modifier = 1;
        this.currentGravity = this.baseGravity;
        if (this.modifierLabel) {
          this.events.emit('toast', {
            kind: 'info',
            title: 'GRAVITY NORMALIZED',
            detail: `${this.modifierLabel} has receded.`,
            duration: 3200,
          });
        }
        this.modifierLabel = '';
      }
    }
  }

  setField(active: boolean, target?: THREE.Vector3, mode?: GravityMode, strength?: number, radius?: number): void {
    this.fieldActive = active;
    if (target) this.fieldTarget.copy(target);
    if (mode) this.fieldMode = mode;
    if (strength !== undefined) this.fieldStrength = strength;
    if (radius !== undefined) this.fieldRadius = radius;
  }

  /**
   * Integrate the active field as accelerations on the bodies.
   * `inFieldTime` is reset by the matter system before this call.
   */
  applyField(dt: number, bodies: GravityBody[]): void {
    if (!this.fieldActive) {
      for (let i = 0; i < bodies.length; i++) bodies[i].inFieldTime = 0;
      return;
    }
    const tx = this.fieldTarget.x;
    const ty = this.fieldTarget.y;
    const tz = this.fieldTarget.z;
    const r = this.fieldRadius;
    const r2 = r * r;
    const strength = this.fieldStrength;
    const mode = this.fieldMode;

    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (!b.active) continue;
      const dx = b.position.x - tx;
      const dy = b.position.y - ty;
      const dz = b.position.z - tz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) {
        b.inFieldTime = 0;
        continue;
      }
      // Time spent inside the field accumulates across frames, including at
      // the exact centre of the well, so held matter can become resonant.
      b.inFieldTime += dt;
      if (d2 < 1e-4) {
        if (mode === 'repel' || mode === 'orbit') b.velocity.y += 3.0 * dt;
        continue;
      }
      const dist = Math.sqrt(d2);
      const inv = 1 / dist;
      const nx = dx * inv;
      const ny = dy * inv;
      const nz = dz * inv;
      const falloff = 1 - 0.5 * (dist / r);
      const invMass = 1 / Math.max(0.2, b.mass);

      if (mode === 'attract') {
        const a = strength * 1.18 * falloff * invMass;
        b.velocity.x -= nx * a * dt;
        b.velocity.y -= ny * a * dt;
        b.velocity.z -= nz * a * dt;
      } else if (mode === 'repel') {
        const a = strength * 1.42 * falloff * invMass;
        b.velocity.x += nx * a * dt;
        b.velocity.y += (ny * a + a * 0.16) * dt;
        b.velocity.z += nz * a * dt;
      } else {
        // orbit: steer toward a tangential trajectory around the field centre
        const orbitSpeed = Math.sqrt(Math.max(0.1, strength * 0.58 * dist));
        // tangent = up x radial
        const txv = -nz;
        const tzv = nx;
        const desiredX = txv * orbitSpeed - nx * dist * 0.22;
        const desiredY = (ty + 0.8 - b.position.y) * 0.9;
        const desiredZ = tzv * orbitSpeed - nz * dist * 0.22;
        const steer = Math.min(1, dt * 2.2 * invMass);
        b.velocity.x += (desiredX - b.velocity.x) * steer;
        b.velocity.y += (desiredY - b.velocity.y) * steer;
        b.velocity.z += (desiredZ - b.velocity.z) * steer;
      }

      // safety clamp on field-driven speeds
      const sp2 = b.velocity.x * b.velocity.x + b.velocity.y * b.velocity.y + b.velocity.z * b.velocity.z;
      if (sp2 > 900) {
        const s = 30 / Math.sqrt(sp2);
        b.velocity.x *= s;
        b.velocity.y *= s;
        b.velocity.z *= s;
      }
    }
  }
}
