export type MonsterKind = 'blob' | 'fast' | 'tank' | 'jumper';

export interface Monster {
  id: number;
  kind: MonsterKind;
  x: number;
  y: number;
  baseX: number;
  speed: number;
  radius: number;
  hp: number;
  maxHp: number;
  hue: number;
  wobbleAmp: number;
  wobbleFreq: number;
  phase: number;
  attacking: boolean;
  attackX: number;
  attackY: number;
  hitFlash: number;
  /** jumpers: how high the body is off the ground right now (world units; the shadow stays on the ground) */
  lift?: number;
  /** jumpers: where they are in the current hop */
  hop?: { t: number; fromX: number; toX: number };
}

export type DartOwner = 'me' | 'partner';

export interface Dart {
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  owner: DartOwner;
  angle: number;
  /** >0 once the dart has dropped; counts down while it fades */
  dropped: number;
  /** piercing: monsters it can still fly through after a kill */
  pierce?: number;
  /** exploding darts: blast radii, set when the upgrade is owned */
  explode?: { kill: number; damage: number };
  /** it has hit a monster (for accuracy and hit streaks) */
  hit?: boolean;
}

/** an exploding dart's shockwave, drawn as an expanding ring */
/** seconds an explosion's ring is drawn */
export const BLAST_LIFE = 0.4;

export interface Blast {
  x: number;
  y: number;
  kill: number;
  damage: number;
  life: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
}

export interface FloatText {
  x: number;
  y: number;
  text: string;
  life: number;
  color: string;
  /** units/s it floats up; default 50 */
  rise?: number;
}
