/**
 * Player name rules, shared by the browser (instant feedback) and the scores
 * Netlify Function (the real gatekeeper; never trust the client).
 */

export const NAME_MIN = 2;
export const NAME_MAX = 20;

/** Letters and digits from any script, plus a few separators. */
const ALLOWED = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} '._-]*$/u;
const LINKISH = /(https?:|www\.|\.(com|net|org|io|ru|xyz)\b)/i;

export type NameResult = { ok: true; name: string } | { ok: false; error: string };

/** Canonical form: Unicode NFC, trimmed, inner whitespace collapsed to single spaces. */
export function normalizePlayerName(input: string): string {
  return input.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

export function validatePlayerName(input: unknown): NameResult {
  if (typeof input !== 'string') return { ok: false, error: 'Enter a name.' };
  if (input.length > 200) return { ok: false, error: `Use at most ${NAME_MAX} characters.` };
  const name = normalizePlayerName(input);
  // count user-perceived characters, so accents and emoji-free scripts measure fairly
  const length = [...name].length;
  if (length < NAME_MIN) return { ok: false, error: `Use at least ${NAME_MIN} characters.` };
  if (length > NAME_MAX) return { ok: false, error: `Use at most ${NAME_MAX} characters.` };
  if (!ALLOWED.test(name)) {
    return { ok: false, error: "Use letters, numbers, spaces and - ' . _ only, starting with a letter or number." };
  }
  if (LINKISH.test(name)) return { ok: false, error: "Names can't contain links." };
  return { ok: true, name };
}

/** Names are unique on the board regardless of case. */
export const nameKey = (name: string) => normalizePlayerName(name).toLocaleLowerCase('en');
