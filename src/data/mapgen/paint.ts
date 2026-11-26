import { PLAY_COLS, PLAY_ROWS } from '../constants';
import type { DelphiRng } from '../../engine/rng';
import { M, MapCanvas } from './canvas';

/** Converts the material canvas into Tank.exe layer0 (ground) / layer1 (cover) tile ids */
export function paintCanvas(c: MapCanvas, rng: DelphiRng, layer0: Int16Array, layer1: Int16Array): void {
  layer0.fill(-1);
  layer1.fill(-1);
  for (let i = 0; i < PLAY_COLS * PLAY_ROWS; i++) {
    switch (c.cells[i] as M) {
      case M.Brick:
        layer1[i] = 24 + rng.random(4);
        break;
      case M.Weathered:
        layer1[i] = 28 + rng.random(12); // half (28..35) & quarter (36..39) bricks
        break;
      case M.Concrete:
        layer1[i] = 40 + rng.random(4);
        break;
      case M.Cracked:
        layer1[i] = 44 + rng.random(8);
        break;
      case M.Iron:
        layer1[i] = 56 + rng.random(4);
        break;
      case M.Crystal:
        layer1[i] = 60 + rng.random(4);
        break;
      case M.Water:
        layer0[i] = 4 + rng.random(4);
        break;
      case M.Ice:
        layer0[i] = rng.random(4);
        break;
      case M.Grass:
        layer1[i] = 8 + rng.random(4);
        break;
      case M.Scorch:
        layer1[i] = 12 + rng.random(4);
        break;
      case M.GrassWater:
        layer0[i] = 4 + rng.random(4);
        layer1[i] = 8 + rng.random(4);
        break;
      default:
        break;
    }
  }
}
