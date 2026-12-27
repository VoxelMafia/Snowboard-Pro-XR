import type * as THREE from 'three';
import { LOOKS, type Looks, type Wardrobe } from '../progress/Ladder';
import { paintBoard } from './BoardModel';
import { povGloves, povShell } from './PovClothes';
import type { RiderModel } from './RiderModel';
import type { SnowSpray } from './SnowSpray';

/**
 * Puts what the wardrobe says on the player: jacket (seen from behind, from the own eyes and in the headset alike), board
 * and the snow it throws. Called when something changes, never while drawing; what is worn already is left alone, so a
 * rider who never chose anything is drawn exactly as built.
 */
export class Dress {
  private readonly on: Looks = { jacket: LOOKS.jacket[0]!.look, board: LOOKS.board[0]!.look, trail: LOOKS.trail[0]!.look };

  constructor(private readonly wardrobe: Wardrobe, private readonly rider: RiderModel, private readonly board: THREE.Object3D, private readonly spray: SnowSpray) {}

  update(): void {
    const on = this.on as { -readonly [K in keyof Looks]: Looks[K] }, w = this.wardrobe;
    const jacket = w.worn('jacket').look, board = w.worn('board').look, trail = w.worn('trail').look;
    if (jacket !== on.jacket) { this.rider.dye(jacket); povShell().dye(jacket); povGloves().dye(jacket); }
    if (board !== on.board) paintBoard(this.board, board);
    if (trail !== on.trail || (trail === 'board' && board !== on.board)) this.spray.dye(trail === 'board' ? [board.edge, board.edge] : trail);
    Object.assign(on, { jacket, board, trail });
  }
}
