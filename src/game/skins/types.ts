/**
 * A player skin is a set of images, not drawing code: a body seen from behind
 * and a separate throwing arm that rotates around the shoulder. Any PNG or SVG
 * works; coordinates below are in the image's own pixels.
 */
export interface SkinDef {
  id: string;
  name: string;
  body: {
    src: string;
    w: number;
    h: number;
    /** image point placed on the player's position (roughly the body's center of mass) */
    anchorX: number;
    anchorY: number;
    /** right shoulder, where the arm attaches */
    shoulderX: number;
    shoulderY: number;
    /** drawing order: higher draws on top (default 0) */
    z?: number;
  };
  arm: {
    src: string;
    w: number;
    h: number;
    /** shoulder joint; the arm image must point to the right (angle 0) */
    pivotX: number;
    pivotY: number;
    /** where the dart is held, along the arm's axis */
    handX: number;
    /** drawing order: higher draws on top (default 1, in front of the body). The held dart goes with the arm. */
    z?: number;
  };
  /** world units per image pixel */
  scale: number;
  /** arm angle (radians, 0 = right, -π/2 = up) when idle */
  restAngle: number;
}
