const KEY = 'dart-the-monsters:best';

export function getBest(): number {
  const v = Number(localStorage.getItem(KEY));
  return Number.isFinite(v) ? v : 0;
}

/** Saves the score if it beats the best; returns true when it does. */
export function submitScore(score: number): boolean {
  if (score <= getBest()) return false;
  localStorage.setItem(KEY, String(Math.floor(score)));
  return true;
}

const NAME_KEY = 'dart-the-monsters:player-name';

export function getPlayerName(): string | null {
  return localStorage.getItem(NAME_KEY);
}

export function setPlayerName(name: string) {
  localStorage.setItem(NAME_KEY, name);
}
