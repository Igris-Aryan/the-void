export type FrameCallback = (dt: number, elapsed: number, fps: number) => void;
export type PerformanceCallback = (fps: number, frameMs: number) => void;

/**
 * Fixed-cost requestAnimationFrame loop. It never allocates per frame and
 * clamps long frames (tab switches) so physics stays stable.
 */
export class GameLoop {
  private raf = 0;
  private running = false;
  private last = 0;
  private elapsed = 0;
  private fps = 60;
  private frames = 0;
  private accumulator = 0;
  private perfAccumulator = 0;
  private perfFrames = 0;
  private frameMs = 16.6;

  constructor(
    private readonly onFrame: FrameCallback,
    private readonly onPerformance?: PerformanceCallback,
  ) {}

  get currentFps(): number {
    return this.fps;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.accumulator = 0;
    this.perfAccumulator = 0;
    this.perfFrames = 0;
    this.frames = 0;
    this.raf = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.tick);
    const raw = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(Math.max(raw, 0), 0.05);
    this.elapsed += dt;
    this.frames++;
    this.accumulator += raw;
    this.perfFrames++;
    this.perfAccumulator += raw;
    this.frameMs = raw * 1000;

    if (this.accumulator >= 1) {
      this.fps = this.frames / this.accumulator;
      this.frames = 0;
      this.accumulator = 0;
    }
    if (this.onPerformance && this.perfAccumulator >= 2 && this.perfFrames > 10) {
      const avgFps = this.perfFrames / this.perfAccumulator;
      this.onPerformance(avgFps, (this.perfAccumulator * 1000) / this.perfFrames);
      this.perfAccumulator = 0;
      this.perfFrames = 0;
    }

    this.onFrame(dt, this.elapsed, this.fps);
  };
}
