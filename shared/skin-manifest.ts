/**
 * skin.json: the description of one player skin, stored next to its images in
 * src/assets/skins/<id>/. The folder name is the skin id. Shared by the game
 * (which loads every folder), the Skin Lab and the dev-only save endpoint.
 */

export const SKIN_ID_RE = /^[a-z][a-z0-9-]{1,30}$/;
export const SKIN_FILE_RE = /^(body|arm)\.(svg|png|webp)$/;
export const SKIN_NAME_MAX = 24;
/** Default drawing order of each part (higher on top): the arm in front of the body. */
export const DEFAULT_Z = { body: 0, arm: 1 } as const;
const MAX_PX = 8192;

export interface SkinManifest {
  name: string;
  /** position in the skin picker; the lowest is the default skin */
  order: number;
  body: {
    file: string;
    w: number;
    h: number;
    anchorX: number;
    anchorY: number;
    shoulderX: number;
    shoulderY: number;
    z: number;
  };
  arm: {
    file: string;
    w: number;
    h: number;
    pivotX: number;
    pivotY: number;
    handX: number;
    z: number;
  };
  scale: number;
  restAngle: number;
}

type Result = { ok: true; value: SkinManifest } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Checks and normalizes a parsed skin.json, keeping only known fields. */
export function validateSkinManifest(input: unknown): Result {
  if (!isObj(input)) return { ok: false, error: 'skin.json must be an object' };
  const { name, order, body, arm, scale, restAngle } = input;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > SKIN_NAME_MAX)
    return { ok: false, error: `name: 1–${SKIN_NAME_MAX} characters` };
  if (order !== undefined && !num(order, -1e6, 1e6)) return { ok: false, error: 'order must be a number' };
  if (!num(scale, 0.001, 10)) return { ok: false, error: 'scale must be between 0.001 and 10' };
  if (!num(restAngle, -Math.PI * 2, Math.PI * 2)) return { ok: false, error: 'restAngle must be in radians' };

  const part = (p: unknown, kind: 'body' | 'arm', points: string[]) => {
    if (!isObj(p)) return `${kind} is missing`;
    if (typeof p.file !== 'string' || !SKIN_FILE_RE.test(p.file) || !p.file.startsWith(`${kind}.`))
      return `${kind}.file must be ${kind}.svg, ${kind}.png or ${kind}.webp`;
    if (!num(p.w, 1, MAX_PX) || !num(p.h, 1, MAX_PX)) return `${kind}.w and ${kind}.h must be image sizes`;
    for (const k of points) if (!num(p[k], -MAX_PX, MAX_PX)) return `${kind}.${k} must be a number`;
    if (p.z !== undefined && !num(p.z, -100, 100)) return `${kind}.z must be between -100 and 100`;
    return null;
  };
  const be = part(body, 'body', ['anchorX', 'anchorY', 'shoulderX', 'shoulderY']);
  if (be) return { ok: false, error: be };
  const ae = part(arm, 'arm', ['pivotX', 'pivotY', 'handX']);
  if (ae) return { ok: false, error: ae };
  const b = body as Record<string, number> & { file: string };
  const a = arm as Record<string, number> & { file: string };

  return {
    ok: true,
    value: {
      name: name.trim(),
      order: (order as number | undefined) ?? 0,
      body: { file: b.file, w: b.w, h: b.h, anchorX: b.anchorX, anchorY: b.anchorY, shoulderX: b.shoulderX, shoulderY: b.shoulderY, z: b.z ?? DEFAULT_Z.body },
      arm: { file: a.file, w: a.w, h: a.h, pivotX: a.pivotX, pivotY: a.pivotY, handX: a.handX, z: a.z ?? DEFAULT_Z.arm },
      scale,
      restAngle,
    },
  };
}
