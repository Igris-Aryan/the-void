import type { DimensionId } from '../core/GameState';

export interface PortalDef {
  to: DimensionId;
  /** Angle around the main platform, radians. x = cos(a), z = sin(a). */
  angle: number;
  name: string;
  code: string;
}

export type AmbientProfile = 'threshold' | 'crimson' | 'violet' | 'cyan';

export interface DimensionDef {
  id: DimensionId;
  name: string;
  designation: string;
  subtitle: string;
  description: string;
  accent: number;
  accentCss: string;
  secondary: number;
  secondaryCss: string;
  platformColor: number;
  matterDormant: number;
  moteColor: number;
  fogColor: number;
  fogDensity: number;
  skyTop: number;
  skyHorizon: number;
  skyGlow: number;
  sunColor: number;
  sunIntensity: number;
  sunPosition: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  ambientIntensity: number;
  accentLightIntensity: number;
  dustColor: number;
  dustCount: number;
  gravity: number;
  matterGravityScale: number;
  energyRegen: number;
  driftFactor: number;
  ambientProfile: AmbientProfile;
  portals: PortalDef[];
  baseAnomalies: number;
  landmarkName: string;
}

const deg = (d: number): number => (d * Math.PI) / 180;

export const DIMENSIONS: Record<DimensionId, DimensionDef> = {
  0: {
    id: 0,
    name: 'THRESHOLD',
    designation: 'D-00',
    subtitle: 'The still point',
    description: 'A disc of graphite suspended in nothing. The Origin Core waits here, and three gates lead outward.',
    accent: 0xff344d,
    accentCss: '#ff4058',
    secondary: 0xdfe7ff,
    secondaryCss: '#dfe7ff',
    platformColor: 0x15171e,
    matterDormant: 0x3d4354,
    moteColor: 0xffe9d6,
    fogColor: 0x04050a,
    fogDensity: 0.0078,
    skyTop: 0x010206,
    skyHorizon: 0x141021,
    skyGlow: 0x4a1020,
    sunColor: 0xc9d4ff,
    sunIntensity: 2.1,
    sunPosition: [-30, 42, 24],
    hemiSky: 0x232946,
    hemiGround: 0x040409,
    hemiIntensity: 0.7,
    ambientIntensity: 0.2,
    accentLightIntensity: 1.6,
    dustColor: 0xcfd8ff,
    dustCount: 520,
    gravity: 20,
    matterGravityScale: 0.72,
    energyRegen: 1.5,
    driftFactor: 1,
    ambientProfile: 'threshold',
    portals: [
      { to: 1, angle: deg(205), name: 'Crimson Reach', code: 'RIFT 01' },
      { to: 2, angle: deg(270), name: 'Violet Lattice', code: 'RIFT 02' },
      { to: 3, angle: deg(335), name: 'Cyan Fold', code: 'RIFT 03' },
    ],
    baseAnomalies: 2,
    landmarkName: 'Origin Core',
  },
  1: {
    id: 1,
    name: 'CRIMSON REACH',
    designation: 'D-01',
    subtitle: 'The unfinished fire',
    description: 'Heavy basalt, a broken ring, and heat without source. Attention behaves like a flame here.',
    accent: 0xff3b4a,
    accentCss: '#ff4a5a',
    secondary: 0xffb39b,
    secondaryCss: '#ffb39b',
    platformColor: 0x1a1113,
    matterDormant: 0x46262a,
    moteColor: 0xffcfb5,
    fogColor: 0x14060a,
    fogDensity: 0.0105,
    skyTop: 0x030102,
    skyHorizon: 0x2c080d,
    skyGlow: 0xff2e3e,
    sunColor: 0xff7666,
    sunIntensity: 1.9,
    sunPosition: [28, 34, 20],
    hemiSky: 0x5a1a22,
    hemiGround: 0x090203,
    hemiIntensity: 0.62,
    ambientIntensity: 0.16,
    accentLightIntensity: 1.5,
    dustColor: 0xff8a6e,
    dustCount: 440,
    gravity: 15,
    matterGravityScale: 0.6,
    energyRegen: 1.25,
    driftFactor: 0.8,
    ambientProfile: 'crimson',
    portals: [
      { to: 0, angle: deg(200), name: 'Threshold', code: 'RETURN' },
      { to: 2, angle: deg(340), name: 'Violet Lattice', code: 'DEEP RIFT' },
    ],
    baseAnomalies: 3,
    landmarkName: 'The Ash Reliquary',
  },
  2: {
    id: 2,
    name: 'VIOLET LATTICE',
    designation: 'D-02',
    subtitle: 'Distance folded',
    description: 'Low gravity. Open frames hold nothing and everything. Geometry here behaves like memory.',
    accent: 0x9d6bff,
    accentCss: '#a97cff',
    secondary: 0x5fe8ff,
    secondaryCss: '#5fe8ff',
    platformColor: 0x0f0f1c,
    matterDormant: 0x2b2850,
    moteColor: 0xaef4ff,
    fogColor: 0x08051a,
    fogDensity: 0.0092,
    skyTop: 0x020106,
    skyHorizon: 0x1d0f42,
    skyGlow: 0x6a35ff,
    sunColor: 0xc3aeff,
    sunIntensity: 2.0,
    sunPosition: [-34, 40, -16],
    hemiSky: 0x31216a,
    hemiGround: 0x05030e,
    hemiIntensity: 0.72,
    ambientIntensity: 0.22,
    accentLightIntensity: 1.8,
    dustColor: 0xc8b4ff,
    dustCount: 560,
    gravity: 9,
    matterGravityScale: 0.42,
    energyRegen: 1.8,
    driftFactor: 1.25,
    ambientProfile: 'violet',
    portals: [
      { to: 0, angle: deg(205), name: 'Threshold', code: 'RETURN' },
      { to: 3, angle: deg(335), name: 'Cyan Fold', code: 'DEEP RIFT' },
    ],
    baseAnomalies: 3,
    landmarkName: 'The Fold',
  },
  3: {
    id: 3,
    name: 'CYAN FOLD',
    designation: 'D-03',
    subtitle: 'The last silence',
    description: 'High gravity and pale crystal. The Choir stands where the experiment stopped asking questions.',
    accent: 0x54e0ff,
    accentCss: '#63e6ff',
    secondary: 0xe9fbff,
    secondaryCss: '#e9fbff',
    platformColor: 0x0b1419,
    matterDormant: 0x29424c,
    moteColor: 0xc9f8ff,
    fogColor: 0x041218,
    fogDensity: 0.0102,
    skyTop: 0x010508,
    skyHorizon: 0x082c3a,
    skyGlow: 0x2fdcff,
    sunColor: 0xbdefff,
    sunIntensity: 2.2,
    sunPosition: [20, 44, -28],
    hemiSky: 0x124c5e,
    hemiGround: 0x02080b,
    hemiIntensity: 0.68,
    ambientIntensity: 0.22,
    accentLightIntensity: 1.7,
    dustColor: 0xb4f0ff,
    dustCount: 480,
    gravity: 26,
    matterGravityScale: 0.9,
    energyRegen: 1.05,
    driftFactor: 0.65,
    ambientProfile: 'cyan',
    portals: [{ to: 0, angle: deg(270), name: 'Threshold', code: 'RETURN' }],
    baseAnomalies: 3,
    landmarkName: 'The Frozen Choir',
  },
};
