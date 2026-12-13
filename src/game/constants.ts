/** The world is always 1000 units tall; width depends on the screen's aspect ratio. */
export const WORLD_H = 1000;

/** Player's hand (dart origin), measured from the bottom of the screen. */
export const PLAYER_Y_FROM_BOTTOM = 95;
/** Monsters stop here and start attacking the player. */
export const ATTACK_Y = WORLD_H - 175;
/** Monsters spawn this far above the top edge. */
export const SPAWN_Y = -40;

export const DART = {
  /** units/s; any valid swipe throws at least this fast */
  minSpeed: 420,
  maxSpeed: 3000,
  /** swipe speed (units/s) to dart speed */
  throwGain: 1.25,
  /** exponential drag per second: distance ≈ v0 / drag */
  drag: 0.9,
  /** below this a dart drops to the ground */
  stopSpeed: 150,
  cooldown: 0.14,
  length: 34,
};

/**
 * Keyboard throws: dart speed for a Space charge of 0..1. Linear in distance
 * (≈ speed / drag): a tap lands about halfway up, a full charge just past the
 * top of the screen, so the whole hold is useful.
 */
export const chargedSpeed = (charge: number) => {
  const maxSpeed = WORLD_H * 1.3 * DART.drag;
  return DART.minSpeed + (maxSpeed - DART.minSpeed) * Math.min(1, Math.max(0, charge));
};

export const ABILITIES = {
  heal: { chargeTime: 25, amount: 40 },
  multi: { chargeTime: 18, count: 9, spread: 1.0 /* radians across the fan */ },
};

/** After clearing UPGRADE_WAVE (see progress.ts): heal restores more, and the fan has 50% more darts. */
export const UPGRADED_ABILITIES = {
  heal: { ...ABILITIES.heal, amount: 60 },
  multi: { ...ABILITIES.multi, count: Math.ceil(ABILITIES.multi.count * 1.5) },
};

export const abilitiesFor = (upgraded: boolean) => (upgraded ? UPGRADED_ABILITIES : ABILITIES);

export const LIVES = 3;
/** % health per second drained by each attacking monster */
export const DRAIN_PER_MONSTER = 6;
export const INVULN_AFTER_LIFE_LOST = 2.5;
export const INTERMISSION = 2.5;
