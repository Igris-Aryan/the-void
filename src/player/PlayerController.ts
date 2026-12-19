import * as THREE from 'three';
import type { EventSystem, GameEvents } from '../core/EventSystem';
import type { KeyBindings } from '../core/GameState';
import type { GravitySystem } from '../physics/GravitySystem';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { CameraController } from './CameraController';

const PLAYER_RADIUS = 0.42;
const PLAYER_HEIGHT = 1.72;
const WALK_SPEED = 5.8;
const SPRINT_SPEED = 9.8;

export interface PlayerMoveFeedback {
  distance: number;
  grounded: boolean;
}

/**
 * First-person movement: WASD, sprint, buffered/coyote jump, gravity and
 * collision through the analytic physics world. Key bindings are live.
 */
export class PlayerController {
  readonly position = new THREE.Vector3(0, 0, 9);
  readonly velocity = new THREE.Vector3();
  grounded = true;
  enabled = false;
  moving = false;
  sprinting = false;
  distanceMoved = 0;
  exhaustedTime = 0;
  private keys = new Set<string>();
  private bindings: KeyBindings;
  private jumpBuffer = 0;
  private coyote = 0;
  private bobPhase = 0;
  private bobAmplitude = 0;
  private lateral = 0;
  private readonly listeners: Array<() => void> = [];

  constructor(
    private readonly cameraController: CameraController,
    private readonly physics: PhysicsWorld,
    private readonly gravity: GravitySystem,
    bindings: KeyBindings,
    private readonly events: EventSystem<GameEvents>,
  ) {
    this.bindings = bindings;
    this.attach();
  }

  setBindings(bindings: KeyBindings): void {
    this.bindings = bindings;
  }

  private attach(): void {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code === this.bindings.jump) {
        this.jumpBuffer = 0.15;
        if (this.enabled) e.preventDefault();
      }
      this.keys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      this.keys.delete(e.code);
    };
    const onBlur = (): void => {
      this.keys.clear();
    };
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    this.listeners.push(
      () => window.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('keyup', onKeyUp),
      () => window.removeEventListener('blur', onBlur),
    );
  }

  clearInput(): void {
    this.keys.clear();
    this.jumpBuffer = 0;
  }

  reset(position: THREE.Vector3, yaw: number, pitch: number): void {
    this.position.copy(position);
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.moving = false;
    this.sprinting = false;
    this.jumpBuffer = 0;
    this.coyote = 0;
    this.bobPhase = 0;
    this.bobAmplitude = 0;
    this.lateral = 0;
    this.distanceMoved = 0;
    this.keys.clear();
    this.cameraController.setLook(yaw, pitch);
    this.cameraController.update(0.016, this.position, 0, 0, 0, 0);
  }

  /** Advance one frame. Only call while the game is in the playing phase. */
  update(dt: number): void {
    const b = this.bindings;
    const k = this.keys;
    let inputForward = 0;
    let inputRight = 0;
    if (this.enabled) {
      if (k.has(b.forward)) inputForward += 1;
      if (k.has(b.back)) inputForward -= 1;
      if (k.has(b.right)) inputRight += 1;
      if (k.has(b.left)) inputRight -= 1;
    }
    const inputLength = Math.hypot(inputForward, inputRight);
    if (inputLength > 1) {
      inputForward /= inputLength;
      inputRight /= inputLength;
    }
    this.moving = inputLength > 0.01;
    const wantSprint = this.enabled && this.moving && inputForward > 0.1 && k.has(b.sprint);
    this.sprinting = wantSprint;

    const yaw = this.cameraController.yaw;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    // forward = (-sin, 0, -cos), right = (cos, 0, -sin)
    const wishX = -sin * inputForward + cos * inputRight;
    const wishZ = -cos * inputForward - sin * inputRight;

    const maxSpeed = wantSprint ? SPRINT_SPEED : WALK_SPEED;
    const targetVx = wishX * maxSpeed;
    const targetVz = wishZ * maxSpeed;
    const accel = this.grounded ? 1 - Math.exp(-15 * dt) : 1 - Math.exp(-3.8 * dt);
    if (this.moving) {
      this.velocity.x += (targetVx - this.velocity.x) * accel;
      this.velocity.z += (targetVz - this.velocity.z) * accel;
    } else if (this.grounded) {
      const f = Math.exp(-12 * dt);
      this.velocity.x *= f;
      this.velocity.z *= f;
    } else {
      const f = Math.exp(-0.35 * dt);
      this.velocity.x *= f;
      this.velocity.z *= f;
    }

    // jump with buffer and coyote time
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (this.grounded) this.coyote = 0.11;
    else this.coyote = Math.max(0, this.coyote - dt);
    if (this.jumpBuffer > 0 && this.coyote > 0 && this.enabled) {
      const jumpSpeed = 6.55 + this.gravity.currentGravity * 0.085;
      this.velocity.y = jumpSpeed;
      this.grounded = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
    }

    const g = this.gravity.currentGravity;
    this.velocity.y -= g * dt;
    if (this.velocity.y < -44) this.velocity.y = -44;

    const beforeX = this.position.x;
    const beforeZ = this.position.z;
    const result = this.physics.movePlayer(
      this.position,
      this.velocity.x * dt,
      this.velocity.y * dt,
      this.velocity.z * dt,
      PLAYER_RADIUS,
      PLAYER_HEIGHT,
    );
    const wasGrounded = this.grounded;
    // Detect landed state from the resolved move, not just the reported flag.
    this.grounded = result.grounded || (this.velocity.y <= 0 && this.position.y <= 0.0005);
    if (result.grounded) {
      if (this.velocity.y < -8 && !wasGrounded) {
        this.cameraController.addShake(Math.min(0.05, -this.velocity.y * 0.0022), 0.22);
        this.events.emit('player:hit', {});
      }
      this.velocity.y = 0;
    }
    if (result.hitWall) {
      // wall contact doesn't zero the whole velocity; next frame acceleration handles it
    }

    const moved = Math.hypot(this.position.x - beforeX, this.position.z - beforeZ);
    this.distanceMoved += moved;

    // head bob and footsteps
    if (this.grounded && this.moving) {
      const speedFrac = Math.min(1.25, Math.hypot(this.velocity.x, this.velocity.z) / SPRINT_SPEED);
      this.bobPhase += dt * (5.2 + speedFrac * 6.5);
      this.bobAmplitude += ((wantSprint ? 0.062 : 0.036) * Math.min(1, speedFrac * 1.6) - this.bobAmplitude) * Math.min(1, dt * 8);
      if (this.bobPhase > Math.PI) {
        this.bobPhase -= Math.PI;
        this.events.emit('sfx', { name: 'footstep', intensity: wantSprint ? 0.95 : 0.6 });
      }
    } else {
      this.bobAmplitude += (0 - this.bobAmplitude) * Math.min(1, dt * 8);
      if (!this.grounded) this.bobPhase += dt * 1.2;
    }
    this.lateral += (inputRight - this.lateral) * Math.min(1, dt * 9);

    const fovKick = wantSprint ? 5.5 : 0;
    this.cameraController.update(dt, this.position, this.bobAmplitude, this.bobPhase, this.lateral, fovKick);
  }

  dispose(): void {
    for (const off of this.listeners) off();
    this.listeners.length = 0;
    this.keys.clear();
  }
}
