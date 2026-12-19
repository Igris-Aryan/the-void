import './styles/base.css';
import './styles/menu.css';
import './styles/hud.css';
import './styles/journal.css';
import { Game } from './core/Game';

declare global {
  interface Window {
    __VOID__?: Game;
  }
}

function showFatal(message: string): void {
  const screen = document.getElementById('loading-screen');
  if (screen) screen.classList.add('is-hidden');
  const fatal = document.getElementById('fatal-error');
  if (!fatal) return;
  fatal.innerHTML = '';
  fatal.classList.remove('is-hidden');
  const inner = document.createElement('div');
  inner.className = 'fatal-inner';
  const eyebrow = document.createElement('span');
  eyebrow.className = 'eyebrow';
  eyebrow.textContent = 'SIMULATION HALTED';
  const title = document.createElement('h1');
  title.textContent = 'THE VOID COULD NOT OPEN';
  const body = document.createElement('p');
  body.textContent = message;
  const hint = document.createElement('p');
  hint.className = 'fatal-hint';
  hint.textContent = 'THE VOID needs a browser with WebGL2 and hardware acceleration. Update your browser or graphics driver, close other heavy tabs, then reload.';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-primary';
  button.textContent = 'RELOAD';
  button.addEventListener('click', () => window.location.reload());
  inner.append(eyebrow, title, body, hint, button);
  fatal.appendChild(inner);
}

function webgl2Available(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch {
    return false;
  }
}

function boot(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  if (!canvas) {
    showFatal('The simulation viewport is missing from the page.');
    return;
  }
  if (!webgl2Available()) {
    showFatal('WebGL2 is not available on this device or browser.');
    return;
  }
  try {
    const game = new Game(canvas);
    window.__VOID__ = game;
    game.start();
  } catch (error) {
    console.error('[THE VOID] boot failed', error);
    showFatal(error instanceof Error ? error.message : 'Unknown error while starting the renderer.');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
