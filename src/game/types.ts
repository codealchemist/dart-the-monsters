export type MonsterKind = 'blob' | 'fast' | 'tank';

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
