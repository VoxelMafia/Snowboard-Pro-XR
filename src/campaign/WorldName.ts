/**
 * Names on the world's list are made up by the game: "Silent Marmot 27". Everybody can read that list, children too, so
 * nobody can type into it: no insults, no real names, nothing to watch over. A name is one number, and only that is sent.
 * (Append words, never move them: a number already on the list would read differently.)
 */
const HOW = ['Silent', 'Frosty', 'Golden', 'Rapid', 'Lucky', 'Brave', 'Cosmic', 'Mellow', 'Electric', 'Gentle', 'Wild', 'Sunny', 'Midnight', 'Flying', 'Polar', 'Nimble',
  'Dizzy', 'Fearless', 'Floating', 'Glowing', 'Happy', 'Icy', 'Jolly', 'Legendary', 'Magic', 'Northern', 'Patient', 'Quick', 'Roaming', 'Smooth', 'Steep', 'Stormy'] as const;
const WHO = ['Marmot', 'Ibex', 'Fox', 'Lynx', 'Raven', 'Eagle', 'Badger', 'Hare', 'Owl', 'Otter', 'Husky', 'Penguin', 'Yeti', 'Chamois', 'Falcon', 'Ermine',
  'Moose', 'Walrus', 'Narwhal', 'Puffin', 'Reindeer', 'Snowfinch', 'Squirrel', 'Wolf', 'Yak', 'Beaver', 'Condor', 'Dragon', 'Hedgehog', 'Kestrel', 'Llama', 'Seal'] as const;
const OF = 100;
export const NAMES = HOW.length * WHO.length * OF;

export function worldName(n: number): string {
  const i = Math.floor(n / OF);
  return `${HOW[Math.floor(i / WHO.length) % HOW.length]} ${WHO[i % WHO.length]} ${n % OF}`;
}
export const anyName = (): number => Math.floor(Math.random() * NAMES);
