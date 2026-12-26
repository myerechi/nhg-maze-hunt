// Keyboard and mouse. Uses e.code so it works with a Korean keyboard layout / IME.
//
// Mouse: works like a normal first-person shooter. For the whole match the pointer is locked to the
// game, so the cursor is invisible and cannot leave the window. The game does not run without the lock
// (see Game.frame): losing it pauses, and a window that forbids it cannot start a match.
// Movement is read raw where the browser supports it (no Windows pointer acceleration) and is only ever
// multiplied by a constant, so the same hand movement always turns the view by the same angle.
const DIR_KEYS = { KeyD: 0, ArrowRight: 0, KeyS: 1, ArrowDown: 1, KeyA: 2, ArrowLeft: 2, KeyW: 3, ArrowUp: 3 };
const BLOCK = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

/** Typing a name must not press the game's keys: with a Korean layout M is ㅡ, and M mutes. */
const typing = (e) => e.target instanceof HTMLInputElement && e.target.type === 'text';

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.down = new Set();
    this.dirStack = [];        // held direction keys, most recent last
    this.mdx = 0;
    this.mdy = 0;
    this.fire = false;
    this.fire2 = false;        // second button: the hunter's skill
    this.play = false;         // a match is running: the pointer belongs to the game
    this.look = false;         // 3D phase, alive: mouse movement turns the view
    this.locked = false;
    this.everLocked = false;
    this.raw = true;           // ask for unaccelerated movement; false once the browser refused that
    this.refused = false;      // this window does not allow the pointer lock
    this.pending = 0;          // time the current lock request was sent, 0 = none
    this.retryAt = 0;
    this.onKey = null;
    this.onLost = null;        // the player left the game: Esc, or another window came to the front

    addEventListener('keydown', (e) => {
      if (BLOCK.has(e.code) && !(e.target instanceof HTMLElement && e.target.closest('#overlay'))) e.preventDefault();
      if (e.repeat || typing(e)) return;
      this.down.add(e.code);
      if (e.code in DIR_KEYS) {
        this.dirStack = this.dirStack.filter((c) => c !== e.code);
        this.dirStack.push(e.code);
      }
      if (e.code === 'Space') this.fire = true;
      if (e.code === 'KeyF') this.fire2 = true;
      this.onKey?.(e.code);
    });
    addEventListener('keyup', (e) => {
      this.down.delete(e.code);
      this.dirStack = this.dirStack.filter((c) => c !== e.code);
    });
    addEventListener('blur', () => {
      this.down.clear();
      this.dirStack = [];
      if (this.play) this.onLost?.();
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.play) this.onLost?.(); });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked || !this.look) return;
      this.mdx += e.movementX || 0;
      this.mdy += e.movementY || 0;
    });
    document.addEventListener('mousedown', (e) => {
      if (e.button === 2 && this.play && this.locked) this.fire2 = true;
      if (e.button !== 0 || !this.play) return;
      if (this.locked) this.fire = true;
      else this.tryLock(); // this click only brings the mouse back into the game, it does not shoot
    });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      this.pending = 0;
      if (this.locked) {
        this.everLocked = true;
        this.refused = false;
        this.mdx = this.mdy = 0;
        this.fire = this.fire2 = false;
        if (!this.play) document.exitPointerLock(); // the match ended while the request was on its way
      } else if (was && this.play) {
        this.retryAt = performance.now() + 1300; // browsers refuse a new lock right after Esc
        this.onLost?.();
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** A match is being played (lock the pointer) or a screen with buttons is up (release it). */
  setPlay(on) {
    if (on && !this.play) this.refused = false;
    this.play = on;
    if (on) this.tryLock();
    else if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  /** Turn 3D mouse look on (phase 2, alive) or off. */
  setLook(on) {
    if (on === this.look) return;
    this.look = on;
    this.mdx = this.mdy = 0;
    this.fire = this.fire2 = false;
  }

  /** Browsers want a recent click or key press for this; without one it does nothing. */
  tryLock() {
    const now = performance.now();
    if (this.pending && now - this.pending > 2000) this.lockFailed(); // the window never answered
    if (this.locked || this.refused || this.pending || now < this.retryAt) return;
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
    this.pending = now;
    this.request();
  }

  async request() {
    const c = this.canvas;
    try {
      if (!c.requestPointerLock) throw new Error('no pointer lock');
      await c.requestPointerLock(this.raw ? { unadjustedMovement: true } : undefined);
    } catch (err) {
      if (this.raw && err?.name === 'NotSupportedError') {
        this.raw = false;
        await this.request();
      } else this.lockFailed(err);
    }
  }

  lockFailed(err) {
    this.pending = 0;
    if (this.locked) return;
    this.lastError = String(err);
    if (this.everLocked) this.retryAt = performance.now() + 700; // worked before: only too early after Esc
    else this.refused = true;
  }

  /** The match must stand still until the mouse is locked. */
  waiting() { return this.play && !this.locked; }

  /** True while the player has to click to get the mouse back. */
  needsClick() {
    return this.waiting() && !this.pending && !(navigator.userActivation && navigator.userActivation.isActive);
  }

  p1Dir() {
    const c = this.dirStack[this.dirStack.length - 1];
    return c === undefined ? -1 : DIR_KEYS[c];
  }

  key(code) { return this.down.has(code); }

  consumeMouse() {
    const r = [this.mdx, this.mdy];
    this.mdx = this.mdy = 0;
    return r;
  }

  consumeFire() {
    const f = this.fire;
    this.fire = this.fire2 = false;
    return f;
  }
}
