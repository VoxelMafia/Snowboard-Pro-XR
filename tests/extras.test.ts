import { describe, expect, it } from 'vitest';
import { extraFiles, Extras, type Extra } from '../src/app/Extras';
import type { Game } from '../src/app/Game';

const game = {} as Game;
const told: string[] = [];
const make = (name: string, extra: Extra | null) => ({ [`../extras/${name}.ts`]: { default: (g: Game) => { expect(g).toBe(game); return extra; } } });

describe('features that hook themselves in', () => {
  it('are called at their own moments only, in the order of their file names', () => {
    told.length = 0;
    const extras = new Extras({
      ...make('b', { step: (dt) => told.push(`b step ${dt}`), frame: (dt) => told.push(`b frame ${dt}`) }),
      ...make('a', { step: (dt) => told.push(`a step ${dt}`), placed: (s, l) => told.push(`a at ${s} ${l}`) }),
      ...make('off', null),
    }, game);
    expect(Object.keys(extras.on)).toEqual(['a', 'b']);
    extras.placed(200, -4);
    extras.step(1);
    extras.frame(2);
    expect(told).toEqual(['a at 200 -4', 'a step 1', 'b step 1', 'b frame 2']);
  });
  it('are found by the build', () => {
    for (const [path, file] of Object.entries(extraFiles())) expect(typeof file.default, path).toBe('function');
  });
});
