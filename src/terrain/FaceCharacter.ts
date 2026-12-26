/**
 * What kind of mountain each face of the giant mountain is (MountainShape: ?mountain=1). A face that is
 * not listed looks as the slope always did; face 0, today's slope, is never listed.
 */
export type Character = 'glacier' | 'canyon';

const CHARACTERS: Readonly<Record<number, Character>> = {
  1: 'glacier',
  2: 'canyon',
};

export const characterOf = (face: number): Character | null => CHARACTERS[face] ?? null;
