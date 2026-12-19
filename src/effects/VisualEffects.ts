import * as THREE from 'three';
import type { GravityMode } from '../core/GameState';

export const FIELD_COLORS: Record<GravityMode, number> = {
  attract: 0xff4058,
  repel: 0xa9e8ff,
  orbit: 0xa97cff,
};

/**
 * World-space ability feedback: gravity field rings, anchor beam, and the
 * harvest tether. Everything is pre-built and toggled by visibility.
 */
export class VisualEffects {
  readonly group = new THREE.Group();

  private readonly fieldGroup = new THREE.Group();
  private readonly ringOuter: THREE.Mesh;
  private readonly ringMid: THREE.Mesh;
  private readonly ringInner: THREE.Mesh;
  private readonly ringVertical: THREE.Mesh;
  private readonly coreSphere: THREE.Mesh;
  private readonly fieldLine: THREE.Line;
  private readonly fieldLineGeo: THREE.BufferGeometry;

  private readonly harvestLine: THREE.Line;
  private readonly harvestGeo: THREE.BufferGeometry;

  private readonly matOuter: THREE.MeshBasicMaterial;
  private readonly matMid: THREE.MeshBasicMaterial;
  private readonly matInner: THREE.MeshBasicMaterial;
  private readonly matVertical: THREE.MeshBasicMaterial;
  private readonly matCore: THREE.MeshBasicMaterial;
  private readonly fieldLineMat: THREE.LineBasicMaterial;
  private readonly harvestMat: THREE.LineBasicMaterial;

  private readonly geoOuter: THREE.TorusGeometry;
  private readonly geoSmall: THREE.TorusGeometry;
  private readonly geoCore: THREE.SphereGeometry;
  private fieldColor = new THREE.Color(FIELD_COLORS.attract);
  private lastMode: GravityMode | null = null;
  private harvestColor = new THREE.Color(0xffe9d6);
  private harvestVisible = false;
  private fieldVisible = false;
  private readonly fromTmp = new THREE.Vector3();

  constructor() {
    this.group.name = 'visual-effects';

    this.geoOuter = new THREE.TorusGeometry(1, 0.016, 6, 96);
    this.geoSmall = new THREE.TorusGeometry(1, 0.02, 6, 64);
    this.geoCore = new THREE.SphereGeometry(0.14, 16, 12);

    this.matOuter = new THREE.MeshBasicMaterial({
      color: FIELD_COLORS.attract,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.matMid = this.matOuter.clone();
    this.matMid.opacity = 0.38;
    this.matInner = this.matOuter.clone();
    this.matInner.opacity = 0.55;
    this.matVertical = this.matOuter.clone();
    this.matVertical.opacity = 0.75;
    this.matCore = new THREE.MeshBasicMaterial({
      color: FIELD_COLORS.attract,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    this.ringOuter = new THREE.Mesh(this.geoOuter, this.matOuter);
    this.ringOuter.rotation.x = Math.PI / 2;
    this.ringMid = new THREE.Mesh(this.geoOuter, this.matMid);
    this.ringMid.rotation.x = Math.PI / 2;
    this.ringInner = new THREE.Mesh(this.geoSmall, this.matInner);
    this.ringInner.rotation.x = Math.PI / 2;
    this.ringVertical = new THREE.Mesh(this.geoSmall, this.matVertical);
    this.coreSphere = new THREE.Mesh(this.geoCore, this.matCore);
    this.fieldGroup.add(this.ringOuter, this.ringMid, this.ringInner, this.ringVertical, this.coreSphere);
    this.fieldGroup.visible = false;
    this.fieldGroup.renderOrder = 4;
    this.group.add(this.fieldGroup);

    this.fieldLineGeo = new THREE.BufferGeometry();
    this.fieldLineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.fieldLineMat = new THREE.LineBasicMaterial({
      color: FIELD_COLORS.attract,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.fieldLine = new THREE.Line(this.fieldLineGeo, this.fieldLineMat);
    this.fieldLine.frustumCulled = false;
    this.fieldLine.visible = false;
    this.group.add(this.fieldLine);

    this.harvestGeo = new THREE.BufferGeometry();
    this.harvestGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.harvestMat = new THREE.LineBasicMaterial({
      color: 0xffe9d6,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.harvestLine = new THREE.Line(this.harvestGeo, this.harvestMat);
    this.harvestLine.frustumCulled = false;
    this.harvestLine.visible = false;
    this.group.add(this.harvestLine);
  }

  setHarvestColor(color: number): void {
    this.harvestColor.setHex(color);
    this.harvestMat.color.copy(this.harvestColor).multiplyScalar(1.25);
  }

  update(
    time: number,
    camera: THREE.Camera,
    fieldActive: boolean,
    fieldTarget: THREE.Vector3,
    fieldRadius: number,
    fieldMode: GravityMode,
    harvestActive: boolean,
    harvestPoint: THREE.Vector3 | null,
  ): void {
    // ---- gravity field ----
    if (fieldActive !== this.fieldVisible) {
      this.fieldVisible = fieldActive;
      this.fieldGroup.visible = fieldActive;
      this.fieldLine.visible = fieldActive;
    }
    if (fieldActive) {
      if (this.lastMode !== fieldMode) {
        this.lastMode = fieldMode;
        this.fieldColor.setHex(FIELD_COLORS[fieldMode]);
        this.matOuter.color.copy(this.fieldColor);
        this.matMid.color.copy(this.fieldColor);
        this.matInner.color.copy(this.fieldColor);
        this.matVertical.color.copy(this.fieldColor);
        this.matCore.color.copy(this.fieldColor);
        this.fieldLineMat.color.copy(this.fieldColor);
      }
      const pulse = 1 + Math.sin(time * 4.2) * 0.018;
      const r = fieldRadius;
      this.fieldGroup.position.set(fieldTarget.x, fieldTarget.y + 0.06, fieldTarget.z);
      this.ringOuter.scale.set(r * pulse, r * pulse, r);
      this.ringOuter.rotation.z = time * 0.12;
      const mid = r * (0.66 + 0.045 * Math.sin(time * 2.6));
      this.ringMid.scale.set(mid, mid, mid);
      this.ringInner.scale.set(0.34 * r, 0.34 * r, 0.34 * r);
      this.ringInner.rotation.z = -time * 0.35;
      this.ringVertical.rotation.set(0, time * 0.7, 0.45);
      this.ringVertical.scale.set(0.62, 0.62, 0.62);
      this.ringVertical.position.y = 0.65 + Math.sin(time * 1.8) * 0.12;
      const cs = 0.8 + Math.sin(time * 5.0) * 0.15;
      this.coreSphere.scale.setScalar(cs);
      this.coreSphere.position.y = this.ringVertical.position.y;
      this.matOuter.opacity = 0.62 + 0.14 * Math.sin(time * 3.1);
      this.matVertical.opacity = 0.65 + 0.2 * Math.sin(time * 4.4);

      const arr = (this.fieldLineGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      arr[0] = camera.position.x;
      arr[1] = camera.position.y - 0.28;
      arr[2] = camera.position.z;
      arr[3] = fieldTarget.x;
      arr[4] = fieldTarget.y + 0.06;
      arr[5] = fieldTarget.z;
      (this.fieldLineGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    // ---- harvest tether ----
    if (harvestActive && harvestPoint) {
      this.harvestVisible = true;
      this.harvestLine.visible = true;
      const arr = (this.harvestGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      // start slightly below and to the right of the camera, like an emitter
      this.fromTmp.set(0.26, -0.24, -0.42).applyQuaternion(camera.quaternion);
      arr[0] = camera.position.x + this.fromTmp.x;
      arr[1] = camera.position.y + this.fromTmp.y;
      arr[2] = camera.position.z + this.fromTmp.z;
      arr[3] = harvestPoint.x;
      arr[4] = harvestPoint.y;
      arr[5] = harvestPoint.z;
      (this.harvestGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      this.harvestMat.opacity = 0.5 + 0.25 * Math.sin(time * 22);
    } else if (this.harvestVisible) {
      this.harvestVisible = false;
      this.harvestLine.visible = false;
    }
  }

  dispose(): void {
    this.geoOuter.dispose();
    this.geoSmall.dispose();
    this.geoCore.dispose();
    this.matOuter.dispose();
    this.matMid.dispose();
    this.matInner.dispose();
    this.matVertical.dispose();
    this.matCore.dispose();
    this.fieldLineGeo.dispose();
    this.fieldLineMat.dispose();
    this.harvestGeo.dispose();
    this.harvestMat.dispose();
    this.group.removeFromParent();
  }
}
