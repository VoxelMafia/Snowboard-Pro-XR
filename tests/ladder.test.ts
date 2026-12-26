import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LocalBook } from '../src/campaign/ScoreBook';
import type { FlagStore } from '../src/flow/DreamPolicy';
import { above, ahead, between, joinLook, KINDS, lookIn, LOOKS, news, REWARDS, Wardrobe } from '../src/progress/Ladder';
import { carPoints, levelOf, needs } from '../src/progress/Level';
import { heliPeaks, MARKS_KM, Progress } from '../src/progress/Progress';
import { joined, keptIn, readCode, writeCode, type Save } from '../src/progress/SaveCode';
import { BodyShell } from '../src/render/BodyShell';
import { GloveFingers } from '../src/render/GloveFingers';
import { BOARD_DECKS, OUTFIT } from '../src/render/OutfitColors';

const store = (): FlagStore & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, get: (k) => m.get(k) ?? null, set: (k, v) => { m.set(k, v); } }; };
const PEAKS = heliPeaks(0, 0);
/** A device as the two old ladders left it. */
function device(marks: number, points: number, banked = 0) {
  const s = store();
  s.set('sbx.progress.v1', JSON.stringify({ level: marks, saves: marks, bestSaved: 0, banked, peak: 'home' }));
  const book = new LocalBook(s), car = new Progress(s, PEAKS);
  book.earn(points);
  car.trackPoints = () => book.points;
  return { s, book, car };
}

describe('one ladder out of two', () => {
  it('takes nobody a level or a peak, whatever they had on either ladder', () => {
    for (let marks = 0; marks <= MARKS_KM.length; marks++) for (const points of [0, 1, 3999, 4000, 40_000, 250_000, 900_000]) {
      const { car } = device(marks, points);
      expect(car.rank, `${marks} marks, ${points} points`).toBeGreaterThanOrEqual(levelOf(points)); // the tracks' level
      for (const p of PEAKS) if (p.level <= marks) expect(car.unlocked(p), p.id).toBe(true); // the car's
    }
    // Nothing ridden: the first level, and home.
    const { car } = device(0, 0);
    expect([car.rank, car.heliOpen, PEAKS.filter((p) => car.unlocked(p)).map((p) => p.id)]).toEqual([1, false, ['home']]);
  });

  it('opens a peak with every mark, by the car alone', () => {
    for (let k = 0; k <= MARKS_KM.length; k++) expect(levelOf(carPoints({ level: k, banked: 0 }))).toBe(k + 1);
    for (let l = 1; l < 40; l++) expect([levelOf(needs(l)), levelOf(needs(l + 1) - 1)]).toEqual([l, l]);
  });

  it('says at the car what the run brought', () => {
    const { car } = device(0, 30_000);
    expect(car.rank).toBe(3);
    const r = car.save(2, 8200.6); // the first save, at 8 km
    expect(r).toMatchObject({ from: 3, rank: 5, earned: 36_000 + 8200, heliUnlocked: false });
    expect(r.unlocked.map((p) => p.id)).toEqual(['pillows', 'couloir']);
    expect(car.save(2, 8000)).toMatchObject({ from: 5, rank: 5, earned: 8000 + 0, unlocked: [] });
  });
});

describe('the rewards', () => {
  it('has something new on every level up to 15, each once', () => {
    for (let l = 2; l <= 15; l++) expect(between(l - 1, l).length, `level ${l}`).toBeGreaterThan(0);
    expect(new Set(REWARDS.map((r) => r.kind + r.id)).size).toBe(REWARDS.length);
    expect(REWARDS.filter((r) => r.kind === 'peak').map((r) => r.id)).toEqual(PEAKS.slice(1).map((p) => p.id));
    expect([news(4, 5), news(5, 5), above(20)]).toEqual(['New: Magma board, Couloir Crown by helicopter', '', []]);
    expect([ahead(8), ahead(15)]).toEqual(['Level 9 brings: Moss green jacket', '']);
  });

  it('starts everybody in what the game was always drawn in', () => {
    const [jacket, board, trail] = [LOOKS.jacket[0]!, LOOKS.board[0]!, LOOKS.trail[0]!];
    expect(jacket.look).toEqual({ main: OUTFIT.jacket, trim: OUTFIT.jacketDark, flap: OUTFIT.yoke });
    expect([board.look.edge, board.look.deck.top, board.look.deck.sheen, trail.look]).toEqual([OUTFIT.boardEdge, BOARD_DECKS.black.top, BOARD_DECKS.black.sheen, null]);
    for (const k of KINDS) expect(LOOKS[k].map((l) => l.level).filter((l) => l === 1)).toHaveLength(1);
  });

  it('is worn only when open and only when chosen', () => {
    const s = store();
    let level = 5, changes = 0;
    const w = new Wardrobe(s, () => ({ level, points: needs(level) }));
    w.onChange = () => { changes++; };
    expect(KINDS.map((k) => w.worn(k).id)).toEqual(['black', 'neon', 'snow']); // (open, but not put on)
    expect(w.fresh.map((r) => r.id)).toEqual(['ice', 'red', 'gold', 'magma']);
    w.look();
    expect(w.fresh).toEqual([]);
    expect([w.wear('board', 'magma'), w.wear('board', 'violet'), w.wear('jacket', 'nonsense')]).toEqual([true, false, false]);
    expect([w.worn('board').id, changes]).toEqual(['magma', 1]);
    // Kept, and still seen, on the next visit; what is not open there is not worn, and not forgotten either.
    level = 1;
    const later = new Wardrobe(s, () => ({ level, points: 0 }));
    expect(later.worn('board').id).toBe('neon');
    level = 6;
    expect([later.worn('board').id, later.fresh.map((r) => r.id)]).toEqual(['magma', ['ice']]);
    s.set('sbx.look', '{"board":7,"jacket":"__proto__","seen":"x"');
    expect(new Wardrobe(s, () => ({ level, points: 0 })).worn('jacket').id).toBe('black');
  });
});

describe('looks in the save code', () => {
  const save = (x: ReturnType<typeof readCode>): Save => { if (typeof x === 'string') throw new Error(x); return x; };
  it('go along, and never undress somebody who has chosen', () => {
    const a = store(), b = store();
    joinLook(a, { jacket: 'moss', board: 'magma' });
    joinLook(b, { board: 'ice' });
    const got = save(readCode(writeCode(keptIn(a, 'Zoë'))));
    expect(got.look).toMatchObject({ jacket: 'moss', board: 'magma' });
    for (const [k, v] of joined(b, got)) b.set(k, v);
    expect(lookIn(b).chosen).toEqual({ jacket: 'moss', board: 'ice' });
    expect(joined(b, got).size).toBe(0);
    joinLook(b, { trail: 'from a stranger' });
    expect(lookIn(b).chosen.trail).toBeUndefined();
  });

  it('reads the codes made before there were looks', () => {
    const old = save(readCode('SPXR1.AQRab8OrmHUDBKQ/oJwBqEa8BbQQBk1ldGhvZAEEWm/DqwENc3Vuc2V0LXRyaXBsZQ4BuWAB46uHBg.'));
    expect([old.name, old.points, old.car.level, old.tracks[0]!.medal, old.look]).toEqual(['Zoë', 15000, 3, 2, {}]);
  });
});

describe('another jacket', () => {
  const near = (c: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, hex: number): number => {
    const w = new THREE.Color(hex);
    let n = 0;
    for (let i = 0; i < c.count; i++) if (Math.hypot(c.getX(i) - w.r, c.getY(i) - w.g, c.getZ(i) - w.b) < 1e-3) n++;
    return n;
  };
  it('colours jacket and cuffs, and leaves pants and gloves as they were', () => {
    const red = LOOKS.jacket[1]!.look, shell = new BodyShell(), c = shell.geometry.getAttribute('color'), pants = near(c, OUTFIT.pants), cloth = near(c, OUTFIT.jacket);
    expect(Math.min(pants, cloth)).toBeGreaterThan(100);
    shell.dye(red);
    expect([near(c, OUTFIT.pants), near(c, OUTFIT.jacket)]).toEqual([pants, 0]);
    expect(near(c, red.main) / cloth).toBeGreaterThan(0.99); // (but for a few points with a breath of the trim)
    const g = new GloveFingers(), hand = g.geometry(0).getAttribute('color'), cuff = near(hand, OUTFIT.jacket), before = Array.from(hand.array);
    expect(cuff).toBeGreaterThan(10);
    g.dye(red);
    expect(near(hand, red.main)).toBe(cuff);
    const changed = before.filter((v, i) => v !== hand.array[i]).length / 3;
    expect(changed).toBeLessThan(before.length / 3 / 4);
    g.dye(LOOKS.jacket[0]!.look);
    expect(Array.from(hand.array)).toEqual(before);
  });
});
