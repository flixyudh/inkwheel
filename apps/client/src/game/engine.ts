import { Engine, Scene } from './bjs.js';
import { useDevice } from '../stores/session.js';

/**
 * One canvas for the whole session (Client UI spec, App shell): scenes swap inside it. Menus render at
 * 30 fps, races at the device cap; rendering pauses while a screen covers the canvas or the tab is hidden.
 */
class World {
  engine: Engine | null = null;
  scene: Scene | null = null;
  private mode: 'menu' | 'race' | 'paused' = 'menu';
  private last = 0;
  private covered = false;
  private onFrame = new Set<(dtMs: number) => void>();
  /** Benchmark result used by the Auto quality preset. */
  autoPreset: 'low' | 'medium' | 'high' = 'medium';

  init(canvas: HTMLCanvasElement): void {
    if (this.engine) return;
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: false, stencil: false, antialias: true, powerPreference: 'high-performance', adaptToDeviceRatio: true }, true);
    this.applyQuality();
    window.addEventListener('resize', () => this.engine?.resize());
    document.addEventListener('visibilitychange', () => (document.hidden ? this.engine?.stopRenderLoop() : this.start()));
    this.start();
    useDevice.subscribe(() => this.applyQuality());
  }

  preset(): 'low' | 'medium' | 'high' {
    const q = useDevice.getState().quality;
    return q === 'auto' ? this.autoPreset : q;
  }

  applyQuality(): void {
    if (!this.engine) return;
    const p = this.preset();
    const scale = p === 'low' ? 0.6 : p === 'medium' ? 0.8 : 1;
    this.engine.setHardwareScalingLevel(1 / (scale * Math.min(window.devicePixelRatio || 1, 2)));
  }

  setScene(scene: Scene | null, mode: 'menu' | 'race'): void {
    const old = this.scene;
    this.scene = scene;
    this.mode = mode;
    if (old && old !== scene) old.dispose();
  }

  setCovered(c: boolean): void {
    this.covered = c;
  }

  frame(cb: (dtMs: number) => void): () => void {
    this.onFrame.add(cb);
    return () => this.onFrame.delete(cb);
  }

  private start(): void {
    if (!this.engine) return;
    this.engine.stopRenderLoop();
    this.engine.runRenderLoop(() => {
      const now = performance.now();
      const dev = useDevice.getState();
      const cap = this.mode === 'race' ? (this.preset() === 'low' ? 30 : dev.fpsCap) : 30;
      if (now - this.last < 1000 / cap - 2) return;
      const dt = Math.min(100, now - this.last);
      this.last = now;
      for (const cb of this.onFrame) cb(dt);
      if (this.scene && !(this.covered && this.mode !== 'race')) this.scene.render();
    });
  }

  /** A 3-second benchmark for Auto quality (draws the current scene without a cap). */
  async benchmark(): Promise<void> {
    if (!this.engine || !this.scene) return;
    const t0 = performance.now();
    let frames = 0;
    await new Promise<void>((resolve) => {
      const stop = this.frame(() => {
        frames++;
        if (performance.now() - t0 > 3000) {
          stop();
          resolve();
        }
      });
    });
    const fps = (frames * 1000) / (performance.now() - t0);
    this.autoPreset = fps >= 28 ? 'high' : fps >= 22 ? 'medium' : 'low';
    this.applyQuality();
  }

  /** Step down one preset when a race stays under target for 10 seconds (Auto only). */
  stepDown(): void {
    if (useDevice.getState().quality !== 'auto') return;
    this.autoPreset = this.autoPreset === 'high' ? 'medium' : 'low';
    this.applyQuality();
  }
}

export const world = new World();
