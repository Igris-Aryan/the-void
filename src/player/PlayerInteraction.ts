import * as THREE from 'three';
import type { EventSystem, GameEvents, InteractHint } from '../core/EventSystem';

export interface Interactable {
  id: string;
  /** A hit-sphere mesh positioned at the object's centre (world matrix is read). */
  mesh: THREE.Object3D;
  hitRadius: number;
  /** Verb shown after the key, e.g. "ATTUNE". */
  verb: string | (() => string);
  /** Object name shown under the verb. */
  label: string | (() => string);
  range: number;
  enabled: () => boolean;
  onInteract: () => void;
}

/**
 * Selects the best interactable under the crosshair by ray/sphere tests.
 * This avoids scene-graph ray casts and allocations in the frame loop.
 */
export class PlayerInteraction {
  private items: Interactable[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly center = new THREE.Vector2(0, 0);
  private readonly sphere = new THREE.Sphere();
  private readonly worldCenter = new THREE.Vector3();
  private readonly hitPoint = new THREE.Vector3();
  private current: Interactable | null = null;
  private keyLabel = 'E';
  private visible = false;
  private lastHintText = '';
  private lastHintSub = '';

  constructor(private readonly events: EventSystem<GameEvents>) {}

  setKeyLabel(label: string): void {
    this.keyLabel = label;
    this.lastHintText = '';
  }

  add(item: Interactable): void {
    this.remove(item.id);
    this.items.push(item);
  }

  remove(id: string): void {
    const idx = this.items.findIndex((i) => i.id === id);
    if (idx >= 0) this.items.splice(idx, 1);
    if (this.current && this.current.id === id) this.current = null;
  }

  clear(): void {
    this.items.length = 0;
    this.current = null;
    if (this.visible) {
      this.visible = false;
      this.lastHintText = '';
      this.lastHintSub = '';
      this.events.emit('interact:hint', { text: '', visible: false });
    }
  }

  update(camera: THREE.Camera): void {
    this.raycaster.setFromCamera(this.center, camera);
    const ray = this.raycaster.ray;
    let best: Interactable | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (!item.enabled()) continue;
      item.mesh.updateWorldMatrix(true, false);
      item.mesh.getWorldPosition(this.worldCenter);
      this.sphere.center.copy(this.worldCenter);
      this.sphere.radius = item.hitRadius;
      if (!ray.intersectSphere(this.sphere, this.hitPoint)) continue;
      const dist = this.hitPoint.distanceTo(ray.origin);
      if (dist > item.range || dist >= bestDist) continue;
      bestDist = dist;
      best = item;
    }
    this.current = best;
    if (best) {
      const verb = typeof best.verb === 'function' ? best.verb() : best.verb;
      const label = typeof best.label === 'function' ? best.label() : best.label;
      const text = `${this.keyLabel} — ${verb}`;
      if (!this.visible || text !== this.lastHintText || label !== this.lastHintSub) {
        this.visible = true;
        this.lastHintText = text;
        this.lastHintSub = label;
        const hint: InteractHint = { text, sub: label, visible: true };
        this.events.emit('interact:hint', hint);
      }
    } else if (this.visible) {
      this.visible = false;
      this.lastHintText = '';
      this.lastHintSub = '';
      this.events.emit('interact:hint', { text: '', visible: false });
    }
  }

  hide(): void {
    this.current = null;
    if (this.visible) {
      this.visible = false;
      this.lastHintText = '';
      this.lastHintSub = '';
      this.events.emit('interact:hint', { text: '', visible: false });
    }
  }

  /** Trigger the current target, if any. Returns true when handled. */
  interact(): boolean {
    const target = this.current;
    if (!target) return false;
    if (!target.enabled()) return false;
    target.onInteract();
    return true;
  }

  getCurrent(): Interactable | null {
    return this.current;
  }
}
