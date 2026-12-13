/**
 * Word lists for random player names ("Fruity Tiger", "Brave Worm", …).
 * Edit freely: every combination must pass validatePlayerName (2–20 characters),
 * which tests/names.test.ts checks.
 */

export const ADJECTIVES = [
  'Brave', 'Bouncy', 'Bubbly', 'Calm', 'Cheeky', 'Clever', 'Cosmic', 'Cozy', 'Crafty', 'Curious',
  'Daring', 'Dizzy', 'Dreamy', 'Eager', 'Epic', 'Fancy', 'Fast', 'Fearless', 'Fierce', 'Fluffy',
  'Friendly', 'Fruity', 'Funky', 'Fuzzy', 'Gentle', 'Giddy', 'Glowing', 'Golden', 'Grumpy', 'Happy',
  'Hasty', 'Jolly', 'Jumpy', 'Lucky', 'Mighty', 'Mellow', 'Nimble', 'Noble', 'Peppy', 'Plucky',
  'Quick', 'Quiet', 'Rapid', 'Rowdy', 'Sassy', 'Shiny', 'Silly', 'Sleepy', 'Sneaky', 'Snappy',
  'Speedy', 'Spicy', 'Sporty', 'Sunny', 'Swift', 'Tiny', 'Turbo', 'Witty', 'Wild', 'Zesty',
] as const;

export const ANIMALS = [
  'Alpaca', 'Badger', 'Bat', 'Bear', 'Beaver', 'Bee', 'Bison', 'Camel', 'Cat', 'Cheetah',
  'Chicken', 'Cobra', 'Crab', 'Crow', 'Deer', 'Dog', 'Dolphin', 'Donkey', 'Duck', 'Eagle',
  'Falcon', 'Ferret', 'Fox', 'Frog', 'Gecko', 'Goat', 'Goose', 'Gorilla', 'Hamster', 'Hedgehog',
  'Hippo', 'Horse', 'Koala', 'Lemur', 'Lion', 'Llama', 'Lynx', 'Mole', 'Moose', 'Mouse',
  'Octopus', 'Otter', 'Owl', 'Panda', 'Parrot', 'Penguin', 'Pigeon', 'Puffin', 'Rabbit', 'Raccoon',
  'Shark', 'Sloth', 'Snail', 'Squid', 'Tiger', 'Toucan', 'Turtle', 'Walrus', 'Wolf', 'Worm',
] as const;

const pick = <T>(list: readonly T[], rnd: () => number) => list[Math.floor(rnd() * list.length)];

export function randomPlayerName(rnd: () => number = Math.random): string {
  return `${pick(ADJECTIVES, rnd)} ${pick(ANIMALS, rnd)}`;
}
