import { PlayerInputState } from '../engine/gameEngine';

export function emptyInput(): PlayerInputState {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    fireNormal: false,
    fireSpecial: false,
    join: false,
  };
}

export class InputManager {
  private keys = new Set<string>();
  private justPressed = new Set<string>();

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    // Do not hijack typing inside modal inputs
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'F1', 'F4', 'F5', 'F9'].includes(e.code)
    ) {
      e.preventDefault();
    }
    if (!this.keys.has(e.code)) {
      this.justPressed.add(e.code);
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
    this.justPressed.clear();
  };

  consumeJustPressed(code: string): boolean {
    if (this.justPressed.has(code)) {
      this.justPressed.delete(code);
      return true;
    }
    return false;
  }

  clearJustPressed(): void {
    this.justPressed.clear();
  }

  private isDown(...codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  private pollGamepad(index: number): PlayerInputState {
    const out = emptyInput();
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads[index];
    if (!gp) return out;

    const dead = 0.35;
    const ax = gp.axes[0] ?? 0;
    const ay = gp.axes[1] ?? 0;
    out.up = ay < -dead || Boolean(gp.buttons[12]?.pressed);
    out.down = ay > dead || Boolean(gp.buttons[13]?.pressed);
    out.left = ax < -dead || Boolean(gp.buttons[14]?.pressed);
    out.right = ax > dead || Boolean(gp.buttons[15]?.pressed);
    out.fireNormal = Boolean(gp.buttons[0]?.pressed || gp.buttons[2]?.pressed);
    out.fireSpecial = Boolean(gp.buttons[1]?.pressed || gp.buttons[3]?.pressed);
    out.join = Boolean(gp.buttons[9]?.pressed);
    return out;
  }

  getP1Input(): PlayerInputState {
    const gp = this.pollGamepad(0);
    return {
      up: this.isDown('KeyW') || gp.up,
      down: this.isDown('KeyS') || gp.down,
      left: this.isDown('KeyA') || gp.left,
      right: this.isDown('KeyD') || gp.right,
      // Exact Title.JPG controls: U = Normal Attack, I = Special Attack (J/Space and K as aliases)
      fireNormal: this.isDown('KeyU', 'KeyJ', 'Space') || gp.fireNormal,
      fireSpecial: this.isDown('KeyI', 'KeyK') || gp.fireSpecial,
      join: this.isDown('Digit1') || gp.join,
    };
  }

  getP2Input(): PlayerInputState {
    const gp = this.pollGamepad(1);
    return {
      up: this.isDown('ArrowUp') || gp.up,
      down: this.isDown('ArrowDown') || gp.down,
      left: this.isDown('ArrowLeft') || gp.left,
      right: this.isDown('ArrowRight') || gp.right,
      // Exact Title.JPG controls: Num4 = Normal Attack, Num5 = Special Attack (Num1/Enter and Num2/RShift as aliases)
      fireNormal: this.isDown('Numpad4', 'Numpad1', 'Enter', 'NumpadEnter') || gp.fireNormal,
      fireSpecial: this.isDown('Numpad5', 'Numpad2', 'ShiftRight') || gp.fireSpecial,
      join: this.isDown('Digit2', 'Numpad0') || gp.join,
    };
  }
}
