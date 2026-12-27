import type { LineDef } from '../Line';

/** The glacier's line (being laid out: so far only its middle). */
export const GLACIER_LINE: LineDef = {
  id: 'glacier', name: 'The Heart', face: 1,
  parts: [{ part: 'leg', way: { kind: 'calm', path: [[264, 0], [2560, -40], [4170, 0]] } }],
};
