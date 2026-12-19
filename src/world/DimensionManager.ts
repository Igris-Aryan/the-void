import * as THREE from 'three';
import type { EventSystem, GameEvents } from '../core/EventSystem';
import type { DimensionId, GeneratorConfig, QualityLevel, WorldState } from '../core/GameState';
import type { MatterSystem } from '../physics/MatterSystem';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { EnvironmentManager } from './EnvironmentManager';
import type { AnomalyHooks, AnomalySystem } from './AnomalySystem';
import type { PortalSystem } from '../gameplay/PortalSystem';
import type { ParticleEngine } from '../effects/ParticleEngine';
import type { PlayerInteraction } from '../player/PlayerInteraction';
import { DIMENSIONS, type DimensionDef } from './DimensionConfigs';
import { UniverseGenerator, type AnomalySpec, type GeneratedWorld } from './UniverseGenerator';

export interface DimensionDeps {
  scene: THREE.Scene;
  particles: ParticleEngine;
  physics: PhysicsWorld;
  matter: MatterSystem;
  anomalies: AnomalySystem;
  portals: PortalSystem;
  environment: EnvironmentManager;
  interaction: PlayerInteraction;
  events: EventSystem<GameEvents>;
}

export interface DimensionLoadHooks {
  isDiscovered: (id: string) => boolean;
  onAttune: (spec: AnomalySpec) => void;
  onAttuneCore: () => void;
}

/**
 * Owns the active dimension: generation, wiring of systems, updates and
 * complete disposal on switch. Portal and anomaly visuals are children of
 * the generated root so one traversal releases them.
 */
export class DimensionManager {
  currentDef: DimensionDef | null = null;
  currentWorld: GeneratedWorld | null = null;
  private root: THREE.Group | null = null;
  private loadToken = 0;

  constructor(private readonly deps: DimensionDeps) {}

  get dimension(): DimensionId {
    return this.currentDef ? this.currentDef.id : 0;
  }

  get spawnPoint(): THREE.Vector3 {
    return this.currentWorld ? this.currentWorld.spawn.position : new THREE.Vector3(0, 0.01, 10);
  }

  get spawnYaw(): number {
    return this.currentWorld ? this.currentWorld.spawn.yaw : 0;
  }

  async load(
    def: DimensionDef,
    config: GeneratorConfig,
    worldState: WorldState,
    hooks: DimensionLoadHooks,
    quality: QualityLevel,
    onProgress?: (value: number) => void,
  ): Promise<GeneratedWorld> {
    const token = ++this.loadToken;
    this.disposeCurrent();

    const generator = new UniverseGenerator();
    const build = await generator.generate(def, config, onProgress);
    if (token !== this.loadToken) {
      // A newer load superseded this one; release the orphaned resources.
      this.disposeBuild(build.root);
      throw new Error('Dimension load superseded');
    }

    this.currentDef = def;
    this.currentWorld = build;
    this.root = build.root;
    this.deps.scene.add(build.root);
    this.deps.physics.setColliders(build.colliders);
    this.deps.matter.build(def, build.matterSpecs, build.moteSpecs, worldState, build.killY);
    this.deps.environment.setDimension(def, quality);
    void this.deps.particles;

    this.deps.anomalies.build(
      build.root,
      def.id,
      def.accent,
      def.secondary,
      build.anomalies,
      build.landmark,
      hooks as AnomalyHooks,
    );
    this.deps.portals.build(build.root, def, build.portalSpots);

    if (build.core) {
      const core = build.core;
      this.deps.interaction.add({
        id: 'core:0',
        mesh: core.hitMesh,
        hitRadius: 3.05,
        verb: () => (hooks.isDiscovered('core:0') ? 'LISTEN' : 'ATTUNE'),
        label: 'THE ORIGIN CORE',
        range: 10.5,
        enabled: () => true,
        onInteract: () => hooks.onAttuneCore(),
      });
    }

    worldState.visited = true;
    return build;
  }

  update(dt: number, time: number): void {
    if (this.currentWorld) this.currentWorld.update(dt, time);
    this.deps.portals.update(dt, time);
  }

  /** Release the active dimension. Safe to call repeatedly. */
  disposeCurrent(): void {
    this.deps.interaction.clear();
    this.deps.portals.clear();
    this.deps.anomalies.clear();
    this.deps.matter.clear();
    this.deps.physics.clear();
    if (this.root) {
      this.root.removeFromParent();
      this.disposeBuild(this.root);
    }
    this.root = null;
    this.currentWorld = null;
    this.currentDef = null;
  }

  private disposeBuild(root: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      const material = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
      if (Array.isArray(material)) {
        for (const m of material) if (m) materials.add(m);
      } else if (material) {
        materials.add(material);
      }
    });
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    root.removeFromParent();
    root.clear();
  }

  unload(): void {
    this.loadToken++;
    this.disposeCurrent();
  }
}

export function getDimension(id: number): DimensionDef {
  return DIMENSIONS[(id as DimensionId) ?? 0] ?? DIMENSIONS[0];
}
