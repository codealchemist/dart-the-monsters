import { describe, expect, it } from 'vitest';
import { ADJECTIVES, ANIMALS, randomPlayerName } from '../shared/names.ts';
import { normalizePlayerName, validatePlayerName } from '../shared/player-name.ts';

describe('random names', () => {
  it('has no duplicate words', () => {
    expect(new Set(ADJECTIVES).size).toBe(ADJECTIVES.length);
    expect(new Set(ANIMALS).size).toBe(ANIMALS.length);
  });
  it('every adjective + animal combination is a valid name', () => {
    for (const a of ADJECTIVES) for (const b of ANIMALS) expect(validatePlayerName(`${a} ${b}`)).toEqual({ ok: true, name: `${a} ${b}` });
  });
  it('picks one adjective and one animal', () => {
    const [adj, animal] = randomPlayerName(() => 0.5).split(' ');
    expect(ADJECTIVES).toContain(adj);
    expect(ANIMALS).toContain(animal);
  });
});

describe('validatePlayerName', () => {
  it('normalizes whitespace', () => {
    expect(normalizePlayerName('  Brave \t  Worm ')).toBe('Brave Worm');
    expect(validatePlayerName('  Brave   Worm ')).toEqual({ ok: true, name: 'Brave Worm' });
  });
  it('accepts letters from any script and simple punctuation', () => {
    for (const n of ['José', 'Zoë-2', "O'Neil", 'Ana.B', 'mr_x', '小龙', 'Αλέξης']) expect(validatePlayerName(n).ok).toBe(true);
  });
  it('rejects bad input', () => {
    for (const n of [undefined, 42, '', ' ', 'a', 'x'.repeat(21), '<script>', 'a<b', '-dash', 'hi\u0000there', 'emoji 😀', 'www.spam.com', 'go http:x', '‮evil'])
      expect(validatePlayerName(n).ok, String(n)).toBe(false);
  });
  it('counts characters, not UTF-16 units', () => {
    expect(validatePlayerName('é'.repeat(20)).ok).toBe(true);
  });
});
