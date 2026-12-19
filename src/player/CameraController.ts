import * as THREE from 'three';

export const EYE_HEIGHT = 1.68;

/**
 * First-person camera rig. Mouse look updates yaw/pitch, movement code feeds
 * in the feet position, and the rig adds head bob, FOV kick and shake.
 */
export class CameraController {
  readonly camera: THREE.PerspectiveCamera;
  yaw = 0;
  pitch = 0;
  sensitivity = 1;
  invertY = false;
  baseFov = 78;

  private currentFov = 78;
  private roll = 0;
  private shakeTime = 0;
  private shakeDuration = 0;
  private shakeAmplitude = 0;
  private shakeSeed = 0;
  private fovDirty = true;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.camera.rotation.order = 'YXZ';
  }

  setSensitivity(value: number): void {
    this.sensitivity = Math.max(0.15, Math.min(3.5, value));
  }

  setInvertY(value: boolean): void {
    this.invertY = value;
  }

  setFov(value: number): void {
    this.baseFov = Math.max(60, Math.min(105, value));
    this.fovDirty = true;
  }

  handleMouse(dx: number, dy: number): void {
    const scale = 0.0021 * this.sensitivity;
    this.yaw -= dx * scale;
    this.pitch -= dy * scale * (this.invertY ? -1 : 1);
    this.pitch = Math.max(-1.48, Math.min(1.48, this.pitch));
    // keep yaw bounded to avoid float drift during long sessions
    if (this.yaw > Math.PI * 2) this.yaw -= Math.PI * 2;
    if (this.yaw < -Math.PI * 2) this.yaw += Math.PI * 2;
  }

  setLook(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = Math.max(-1.48, Math.min(1.48, pitch));
    this.shakeTime = 0;
    this.roll = 0;
  }

  addShake(amplitude: number, duration: number): void {
    this.shakeAmplitude = Math.max(this.shakeAmplitude, amplitude);
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeDuration = Math.max(this.shakeDuration, duration);
    this.shakeSeed += 1.37;
  }

  /**
   * @param feet player feet position
   * @param bobAmplitude current head-bob amplitude (0 while airborne)
   * @param bobPhase accumulated step phase
   * @param lateral strafe input, -1..1, for a subtle camera tilt
   * @param fovKick extra degrees while sprinting
   */
  update(
    dt: number,
    feet: THREE.Vector3,
    bobAmplitude: number,
    bobPhase: number,
    lateral: number,
    fovKick: number,
  ): void {
    const bobY = Math.sin(bobPhase * 2) * bobAmplitude;
    const bobX = Math.cos(bobPhase) * bobAmplitude * 0.45;
    let sx = 0;
    let sy = 0;
    let sr = 0;
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const power = this.shakeAmplitude * (this.shakeTime / Math.max(0.001, this.shakeDuration));
      const t = performance.now() * 0.001 + this.shakeSeed;
      sx = Math.sin(t * 53.1) * power;
      sy = Math.cos(t * 47.7) * power;
      sr = Math.sin(t * 39.3) * power * 0.5;
      if (this.shakeTime <= 0) this.shakeAmplitude = 0;
    }
    this.roll += (lateral * -0.011 - this.roll) * Math.min(1, dt * 7);
    this.camera.position.set(feet.x + sx, feet.y + EYE_HEIGHT + bobY + sy, feet.z);
    this.camera.rotation.set(this.pitch + sr * 0.25, this.yaw, this.roll + sr + bobX * 0.012, 'YXZ');

    const targetFov = this.baseFov + fovKick;
    const nextFov = this.currentFov + (targetFov - this.currentFov) * Math.min(1, dt * 7.5);
    if (this.fovDirty || Math.abs(nextFov - this.currentFov) > 0.01) {
      this.currentFov = nextFov;
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
      this.fovDirty = false;
    }
  }

  /** Force the FOV to its base value (used when leaving menu orbit). */
  syncBaseFov(): void {
    this.currentFov = this.baseFov;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.fovDirty = false;
  }

  /** Direction the camera is looking, written into out. */
  getForward(out: THREE.Vector3): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    return out;
  }
}
