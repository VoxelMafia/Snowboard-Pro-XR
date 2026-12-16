/** Letters that can't be mistaken for one another when read out or written down (no I, L, O, and no vowels that spell words). */
export const LETTERS = 'BCDFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 4;

export function makeCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += LETTERS[Math.floor(random() * LETTERS.length)]!;
  return code;
}

/** What someone typed or a link carried, as a room code; '' if it can't be one. */
export function cleanCode(text: string | null): string {
  const code = (text ?? '').toUpperCase().replace(/[\s-]/g, '');
  return code.length === CODE_LENGTH && [...code].every((c) => LETTERS.includes(c)) ? code : '';
}

/** The page's own address with the room in it, for sending to friends. */
export function roomLink(href: string, code: string): string {
  const u = new URL(href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('room', code);
  return u.href;
}
