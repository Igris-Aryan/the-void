import * as THREE from 'three';

export interface ObbCollider {
  type: 'obb';
  center: THREE.Vector3;
  half: THREE.Vector3;
  rotY: number;
  cos: number;
  sin: number;
  minY: number;
  maxY: number;
}

export interface CylCollider {
  type: 'cyl';
  x: number;
  z: number;
  radius: number;
  minY: number;
  maxY: number;
}

export type Collider = ObbCollider | CylCollider;

export interface MoveResult {
  grounded: boolean;
  hitWall: boolean;
}

export interface RayHit {
  distance: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

const EPS = 0.002;

export function makeObb(
  cx: number,
  cy: number,
  cz: number,
  hx: number,
  hy: number,
  hz: number,
  rotY = 0,
): ObbCollider {
  return {
    type: 'obb',
    center: new THREE.Vector3(cx, cy, cz),
    half: new THREE.Vector3(hx, hy, hz),
    rotY,
    cos: Math.cos(rotY),
    sin: Math.sin(rotY),
    minY: cy - hy,
    maxY: cy + hy,
  };
}

export function makeCyl(x: number, z: number, radius: number, minY: number, maxY: number): CylCollider {
  return { type: 'cyl', x, z, radius, minY, maxY };
}

/**
 * Analytic collision world for the player (circle vs. OBB/cylinder in plan view)
 * and for dynamic matter (sphere vs. the same static colliders). Also provides
 * ray casts for ability targeting. No allocation happens in the hot paths.
 */
export class PhysicsWorld {
  colliders: Collider[] = [];
  private readonly moveResult: MoveResult = { grounded: false, hitWall: false };
  private rayTmp = new THREE.Vector3();

  setColliders(colliders: Collider[]): void {
    this.colliders = colliders;
  }

  clear(): void {
    this.colliders = [];
  }

  /** Circle (player footprint) versus one collider in plan view. */
  private overlapsPlan(c: Collider, x: number, z: number, radius: number): boolean {
    if (c.type === 'cyl') {
      const dx = x - c.x;
      const dz = z - c.z;
      const rr = c.radius + radius - EPS;
      return dx * dx + dz * dz < rr * rr;
    }
    const rx = x - c.center.x;
    const rz = z - c.center.z;
    const lx = rx * c.cos - rz * c.sin;
    const lz = rx * c.sin + rz * c.cos;
    const qx = Math.max(-c.half.x, Math.min(c.half.x, lx));
    const qz = Math.max(-c.half.z, Math.min(c.half.z, lz));
    const dx = lx - qx;
    const dz = lz - qz;
    return dx * dx + dz * dz < (radius - EPS) * (radius - EPS);
  }

  private collidesAt(x: number, y: number, z: number, radius: number, height: number): boolean {
    const top = y + height;
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (y >= c.maxY - EPS || top <= c.minY + EPS) continue;
      if (this.overlapsPlan(c, x, z, radius)) return true;
    }
    return false;
  }

  private groundTopAt(x: number, z: number, radius: number, fromY: number, toY: number): number {
    let best = -Infinity;
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      const top = c.maxY;
      if (top > fromY + 0.02 || top < toY - 0.02) continue;
      if (this.overlapsPlan(c, x, z, radius * 0.82)) {
        if (top > best) best = top;
      }
    }
    return best;
  }

  /**
   * Move the player's feet capsule (circle radius + vertical interval) through
   * the colliders, axis by axis and in small sub steps. Returns a shared result
   * object; copy the fields before the next call.
   */
  movePlayer(
    pos: THREE.Vector3,
    dx: number,
    dy: number,
    dz: number,
    radius: number,
    height: number,
  ): MoveResult {
    let grounded = false;
    let hitWall = false;
    const maxMove = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
    const steps = Math.max(1, Math.ceil(maxMove / 0.22));
    const sx = dx / steps;
    const sy = dy / steps;
    const sz = dz / steps;

    for (let s = 0; s < steps; s++) {
      if (sx !== 0) {
        const nx = pos.x + sx;
        if (!this.collidesAt(nx, pos.y, pos.z, radius, height)) pos.x = nx;
        else hitWall = true;
      }
      if (sz !== 0) {
        const nz = pos.z + sz;
        if (!this.collidesAt(pos.x, pos.y, nz, radius, height)) pos.z = nz;
        else hitWall = true;
      }
      if (sy !== 0) {
        const ny = pos.y + sy;
        if (!this.collidesAt(pos.x, ny, pos.z, radius, height)) {
          pos.y = ny;
        } else if (sy < 0) {
          const top = this.groundTopAt(pos.x, pos.z, radius, pos.y, ny);
          if (top > -Infinity) {
            pos.y = top;
            grounded = true;
          }
        } else {
          // head bump: snap under the lowest ceiling if one is close
          pos.y = Math.max(ny, pos.y);
        }
      }
    }

    // keep contact with ground while walking across a flat surface
    if (!grounded && Math.abs(dy) < 0.0001) {
      const top = this.groundTopAt(pos.x, pos.z, radius, pos.y + 0.02, pos.y - 0.02);
      if (top > -Infinity) {
        pos.y = top;
        grounded = true;
      }
    }

    this.moveResult.grounded = grounded;
    this.moveResult.hitWall = hitWall;
    return this.moveResult;
  }

  /**
   * Push a sphere out of static colliders and reflect its velocity.
   * Returns true when the sphere rests on a surface this step.
   */
  resolveSphere(pos: THREE.Vector3, vel: THREE.Vector3, radius: number, restitution = 0.3): boolean {
    let grounded = false;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.colliders.length; i++) {
        const c = this.colliders[i];
        let nx = 0;
        let ny = 0;
        let nz = 0;
        let penetration = 0;
        if (c.type === 'cyl') {
          const qy = Math.max(c.minY, Math.min(c.maxY, pos.y));
          const dx = pos.x - c.x;
          const dz = pos.z - c.z;
          const radial = Math.hypot(dx, dz);
          let ex = 0;
          let ey = 0;
          let ez = 0;
          let hasContact = false;
          if (radial <= c.radius) {
            // above, below, or inside the solid cylinder
            if (pos.y > c.maxY) {
              ey = pos.y - c.maxY;
              hasContact = true;
            } else if (pos.y < c.minY) {
              ey = pos.y - c.minY;
              hasContact = true;
            } else {
              // centre is inside the solid: push out through the nearest face
              const dTop = c.maxY - pos.y;
              const dBottom = pos.y - c.minY;
              const dSide = c.radius - radial;
              if (dTop <= dBottom && dTop <= dSide) {
                ny = 1;
                penetration = radius + dTop;
                hasContact = false;
              } else if (dBottom <= dSide) {
                ny = -1;
                penetration = radius + dBottom;
                hasContact = false;
              } else {
                const inv = radial > 1e-6 ? 1 / radial : 0;
                nx = -dx * inv;
                nz = -dz * inv;
                if (inv === 0) nx = 1;
                penetration = radius + dSide;
                hasContact = false;
              }
            }
          } else {
            // outside the cylinder radius: nearest point is on the rim or cap edge
            const inv = 1 / radial;
            const px = c.x + dx * inv * c.radius;
            const pz = c.z + dz * inv * c.radius;
            ex = pos.x - px;
            ey = pos.y > c.maxY ? pos.y - c.maxY : pos.y < c.minY ? pos.y - c.minY : 0;
            ez = pos.z - pz;
            hasContact = true;
          }
          if (hasContact) {
            const dist = Math.hypot(ex, ey, ez);
            if (dist < radius) {
              if (dist > 1e-5) {
                nx = ex / dist;
                ny = ey / dist;
                nz = ez / dist;
                penetration = radius - dist;
              } else {
                ny = 1;
                penetration = radius;
              }
            }
          }
        } else {
          const rx = pos.x - c.center.x;
          const rz = pos.z - c.center.z;
          const lx = rx * c.cos - rz * c.sin;
          const lz = rx * c.sin + rz * c.cos;
          const qx = Math.max(-c.half.x, Math.min(c.half.x, lx));
          const qy = Math.max(-c.half.y, Math.min(c.half.y, pos.y - c.center.y));
          const qz = Math.max(-c.half.z, Math.min(c.half.z, lz));
          let dx = lx - qx;
          let dy = pos.y - c.center.y - qy;
          let dz = lz - qz;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < radius) {
            if (dist > 1e-5) {
              const lxn = dx / dist;
              const lyn = dy / dist;
              const lzn = dz / dist;
              penetration = radius - dist;
              nx = lxn * c.cos + lzn * c.sin;
              ny = lyn;
              nz = -lxn * c.sin + lzn * c.cos;
            } else {
              // centre inside the box: push out along the nearest face
              const px = c.half.x - Math.abs(lx);
              const py = c.half.y - Math.abs(pos.y - c.center.y);
              const pz = c.half.z - Math.abs(lz);
              if (py <= px && py <= pz) {
                const sign = pos.y >= c.center.y ? 1 : -1;
                nx = 0;
                ny = sign;
                nz = 0;
                penetration = radius + py;
              } else if (px <= pz) {
                const sign = lx >= 0 ? 1 : -1;
                nx = sign * c.cos;
                ny = 0;
                nz = -sign * c.sin;
                penetration = radius + px;
              } else {
                const sign = lz >= 0 ? 1 : -1;
                nx = sign * c.sin;
                ny = 0;
                nz = sign * c.cos;
                penetration = radius + pz;
              }
            }
          }
        }
        if (penetration > 0) {
          pos.x += nx * penetration;
          pos.y += ny * penetration;
          pos.z += nz * penetration;
          const vn = vel.x * nx + vel.y * ny + vel.z * nz;
          if (vn < 0) {
            const j = -(1 + restitution) * vn;
            vel.x += j * nx;
            vel.y += j * ny;
            vel.z += j * nz;
            // simple surface friction
            const tx = vel.x - (vel.x * nx + vel.y * ny + vel.z * nz) * nx;
            const ty = vel.y - (vel.x * nx + vel.y * ny + vel.z * nz) * ny;
            const tz = vel.z - (vel.x * nx + vel.y * ny + vel.z * nz) * nz;
            vel.x -= tx * 0.22;
            vel.y -= ty * 0.22;
            vel.z -= tz * 0.22;
          }
          if (ny > 0.55) grounded = true;
        }
      }
    }
    return grounded;
  }

  /**
   * Analytic ray cast against all static colliders. Writes into `out` and
   * returns true when something was hit within maxDist.
   */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, out: RayHit): boolean {
    let bestT = maxDist;
    let bestNx = 0;
    let bestNy = 0;
    let bestNz = 0;
    let found = false;
    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;

    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (c.type === 'cyl') {
        const dx = dir.x;
        const dz = dir.z;
        const fx = ox - c.x;
        const fz = oz - c.z;
        const a = dx * dx + dz * dz;
        if (a > 1e-8) {
          const b = 2 * (fx * dx + fz * dz);
          const cc = fx * fx + fz * fz - c.radius * c.radius;
          const disc = b * b - 4 * a * cc;
          if (disc >= 0) {
            const sq = Math.sqrt(disc);
            const ts = [(-b - sq) / (2 * a), (-b + sq) / (2 * a)];
            for (let k = 0; k < 2; k++) {
              const t = ts[k];
              if (t > 0.001 && t < bestT) {
                const y = oy + dir.y * t;
                if (y >= c.minY && y <= c.maxY) {
                  bestT = t;
                  bestNx = (ox + dir.x * t - c.x) / c.radius;
                  bestNy = 0;
                  bestNz = (oz + dir.z * t - c.z) / c.radius;
                  found = true;
                }
              }
            }
          }
        }
        if (Math.abs(dir.y) > 1e-6) {
          for (let cap = 0; cap < 2; cap++) {
            const capY = cap === 0 ? c.maxY : c.minY;
            const t = (capY - oy) / dir.y;
            if (t > 0.001 && t < bestT) {
              const px = ox + dir.x * t - c.x;
              const pz = oz + dir.z * t - c.z;
              if (px * px + pz * pz <= c.radius * c.radius) {
                bestT = t;
                bestNx = 0;
                bestNy = cap === 0 ? 1 : -1;
                bestNz = 0;
                found = true;
              }
            }
          }
        }
      } else {
        const rx = ox - c.center.x;
        const rz = oz - c.center.z;
        const lox = rx * c.cos - rz * c.sin;
        const loz = rx * c.sin + rz * c.cos;
        const loy = oy - c.center.y;
        const ldx = dir.x * c.cos - dir.z * c.sin;
        const ldz = dir.x * c.sin + dir.z * c.cos;
        const ldy = dir.y;
        let tmin = 0;
        let tmax = bestT;
        let hitAxis = -1;
        let hitSign = 1;
        let missed = false;
        // X slab
        if (Math.abs(ldx) < 1e-8) {
          if (lox < -c.half.x || lox > c.half.x) missed = true;
        } else {
          let t1 = (-c.half.x - lox) / ldx;
          let t2 = (c.half.x - lox) / ldx;
          let sign = -1;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
            sign = 1;
          }
          if (t1 > tmin) {
            tmin = t1;
            hitAxis = 0;
            hitSign = sign;
          }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) missed = true;
        }
        // Y slab
        if (!missed) {
          if (Math.abs(ldy) < 1e-8) {
            if (loy < -c.half.y || loy > c.half.y) missed = true;
          } else {
            let t1 = (-c.half.y - loy) / ldy;
            let t2 = (c.half.y - loy) / ldy;
            let sign = -1;
            if (t1 > t2) {
              const tmp = t1;
              t1 = t2;
              t2 = tmp;
              sign = 1;
            }
            if (t1 > tmin) {
              tmin = t1;
              hitAxis = 1;
              hitSign = sign;
            }
            if (t2 < tmax) tmax = t2;
            if (tmin > tmax) missed = true;
          }
        }
        // Z slab
        if (!missed) {
          if (Math.abs(ldz) < 1e-8) {
            if (loz < -c.half.z || loz > c.half.z) missed = true;
          } else {
            let t1 = (-c.half.z - loz) / ldz;
            let t2 = (c.half.z - loz) / ldz;
            let sign = -1;
            if (t1 > t2) {
              const tmp = t1;
              t1 = t2;
              t2 = tmp;
              sign = 1;
            }
            if (t1 > tmin) {
              tmin = t1;
              hitAxis = 2;
              hitSign = sign;
            }
            if (t2 < tmax) tmax = t2;
            if (tmin > tmax) missed = true;
          }
        }
        if (!missed && hitAxis >= 0 && tmin > 0.001 && tmin < bestT) {
          bestT = tmin;
          if (hitAxis === 0) {
            bestNx = hitSign * c.cos;
            bestNy = 0;
            bestNz = -hitSign * c.sin;
          } else if (hitAxis === 2) {
            bestNx = hitSign * c.sin;
            bestNy = 0;
            bestNz = hitSign * c.cos;
          } else {
            bestNx = 0;
            bestNy = hitSign;
            bestNz = 0;
          }
          found = true;
        }
      }
    }
    if (!found) return false;
    out.distance = bestT;
    out.point.set(ox + dir.x * bestT, oy + dir.y * bestT, oz + dir.z * bestT);
    out.normal.set(bestNx, bestNy, bestNz);
    return true;
  }
}
