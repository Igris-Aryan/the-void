import {
  BINDING_LABELS,
  DEFAULT_BINDINGS,
  defaultPreferences,
  type BindingName,
  type KeyBindings,
  type Preferences,
  type QualitySetting,
} from '../core/GameState';
import { escapeHtml, formatKey } from './dom';

export interface SettingsCallbacks {
  getPrefs: () => Preferences;
  /** Called whenever a preference changes (before the panel closes). */
  onChange: (prefs: Preferences, changed: string) => void;
  onClose: () => void;
  onSound: (name: 'ui' | 'uiConfirm' | 'deny') => void;
}

const QUALITY_OPTIONS: Array<{ value: QualitySetting; label: string }> = [
  { value: 'auto', label: 'AUTO (device default)' },
  { value: 'low', label: 'LOW — no post-processing' },
  { value: 'medium', label: 'MEDIUM — bloom, 1K shadows' },
  { value: 'high', label: 'HIGH — bloom, SSAO, 2K shadows' },
  { value: 'ultra', label: 'ULTRA — bloom, SSAO, 4K shadows, MSAA' },
];

/**
 * Settings sheet shared by the main menu and the pause menu. Sliders apply
 * live; key bindings are captured by clicking a binding and pressing a key.
 */
export class Settings {
  readonly element: HTMLElement;
  private prefs: Preferences = defaultPreferences();
  private rebinding: BindingName | null = null;
  private valueLabels = new Map<string, HTMLElement>();
  private bindingButtons = new Map<BindingName, HTMLButtonElement>();
  private isOpen = false;

  constructor(private readonly callbacks: SettingsCallbacks) {
    this.element = document.createElement('div');
    this.element.className = 'settings-layer';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');
    this.element.setAttribute('aria-label', 'Settings');
    this.element.innerHTML = this.template();
    this.bind();
    document.body.appendChild(this.element);
  }

  private template(): string {
    const qualityOptions = QUALITY_OPTIONS.map((o) => `<option value="${o.value}">${escapeHtml(o.label)}</option>`).join('');
    const bindingRows = (Object.keys(BINDING_LABELS) as BindingName[])
      .map(
        (name) => `
          <div class="binding-row">
            <span class="binding-name">${escapeHtml(BINDING_LABELS[name])}</span>
            <button type="button" class="keycap binding-btn" data-binding="${name}"></button>
          </div>`,
      )
      .join('');
    return `
      <div class="settings-panel">
        <header class="settings-head">
          <div>
            <span class="eyebrow">INSTRUMENT CONFIGURATION</span>
            <h2>SETTINGS</h2>
          </div>
          <button type="button" class="btn btn-ghost" data-settings="close">CLOSE</button>
        </header>
        <div class="settings-scroll">
          <section class="settings-section">
            <h3>DISPLAY</h3>
            <div class="setting-row">
              <label for="set-quality">Graphics quality</label>
              <select id="set-quality" class="select">${qualityOptions}</select>
            </div>
            <div class="setting-row">
              <label for="set-fov">Field of view <output data-out="fov"></output></label>
              <input id="set-fov" type="range" min="65" max="100" step="1" />
            </div>
            <div class="setting-row">
              <label for="set-sens">Mouse sensitivity <output data-out="sens"></output></label>
              <input id="set-sens" type="range" min="0.2" max="3" step="0.05" />
            </div>
            <div class="setting-row setting-row--inline">
              <label for="set-invert">Invert vertical look</label>
              <input id="set-invert" type="checkbox" class="check" />
            </div>
          </section>
          <section class="settings-section">
            <h3>AUDIO</h3>
            <div class="setting-row setting-row--inline">
              <label for="set-mute">Mute all audio</label>
              <input id="set-mute" type="checkbox" class="check" />
            </div>
            <div class="setting-row">
              <label for="set-master">Master volume <output data-out="master"></output></label>
              <input id="set-master" type="range" min="0" max="1" step="0.01" />
            </div>
            <div class="setting-row">
              <label for="set-ambient">Ambient volume <output data-out="ambient"></output></label>
              <input id="set-ambient" type="range" min="0" max="1" step="0.01" />
            </div>
            <div class="setting-row">
              <label for="set-sfx">Effects volume <output data-out="sfx"></output></label>
              <input id="set-sfx" type="range" min="0" max="1" step="0.01" />
            </div>
            <p class="hintline">Audio starts after your first click. All sound is synthesized live in your browser.</p>
          </section>
          <section class="settings-section">
            <h3>KEY BINDINGS</h3>
            <p class="hintline">Click a binding, then press the key you want. ESC cancels listening. Mouse 1 is fixed to “use ability”; ESC is fixed to pause.</p>
            <div class="bindings-grid">${bindingRows}</div>
          </section>
        </div>
        <footer class="settings-foot">
          <button type="button" class="btn btn-ghost" data-settings="reset">RESTORE DEFAULTS</button>
          <button type="button" class="btn btn-primary" data-settings="done">DONE</button>
        </footer>
      </div>`;
  }

  private bind(): void {
    for (const btn of Array.from(this.element.querySelectorAll<HTMLButtonElement>('.binding-btn'))) {
      const name = btn.dataset.binding as BindingName | undefined;
      if (name) this.bindingButtons.set(name, btn);
    }
    this.element.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const action = target.closest<HTMLElement>('[data-settings]')?.dataset.settings;
      if (action === 'close' || action === 'done') {
        if (this.rebinding) this.cancelRebind();
        this.callbacks.onSound('ui');
        this.callbacks.onClose();
      } else if (action === 'reset') {
        this.prefs = defaultPreferences();
        this.syncControls();
        this.callbacks.onChange(this.clonePrefs(), 'all');
        this.callbacks.onSound('ui');
      }
      const bindingBtn = target.closest<HTMLButtonElement>('[data-binding]');
      if (bindingBtn) {
        e.preventDefault();
        this.beginRebind(bindingBtn.dataset.binding as BindingName);
      }
    });
    this.element.addEventListener('click', (e) => {
      if (e.target === this.element && this.rebinding) this.cancelRebind();
    });
    // stop clicks inside the panel from bubbling to the backdrop close handler
    this.element.querySelector('.settings-panel')?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).classList.contains('settings-layer')) return;
    });

    const input = this.element.querySelector('#set-quality') as HTMLSelectElement;
    input.addEventListener('change', () => {
      this.prefs.quality = input.value as QualitySetting;
      this.commit('quality');
    });
    const bindRange = (id: string, key: 'fov' | 'sensitivity' | 'masterVolume' | 'ambientVolume' | 'sfxVolume', digits: number): void => {
      const range = this.element.querySelector(`#${id}`) as HTMLInputElement;
      range.addEventListener('input', () => {
        this.prefs[key] = Number(range.value);
        const out = this.element.querySelector(`[data-out="${id.replace('set-', '')}"]`) as HTMLElement | null;
        if (out) out.textContent = id === 'set-sens' ? `${this.prefs.sensitivity.toFixed(2)}×` : id === 'set-fov' ? `${Math.round(this.prefs.fov)}°` : `${Math.round(this.prefs[key] * 100)}%`;
        this.commit(key);
      });
    };
    bindRange('set-fov', 'fov', 0);
    bindRange('set-sens', 'sensitivity', 2);
    bindRange('set-master', 'masterVolume', 0);
    bindRange('set-ambient', 'ambientVolume', 0);
    bindRange('set-sfx', 'sfxVolume', 0);
    void this.valueLabels;

    const invert = this.element.querySelector('#set-invert') as HTMLInputElement;
    invert.addEventListener('change', () => {
      this.prefs.invertY = invert.checked;
      this.commit('invertY');
    });
    const mute = this.element.querySelector('#set-mute') as HTMLInputElement;
    mute.addEventListener('change', () => {
      this.prefs.muted = mute.checked;
      this.commit('muted');
    });

    // capture-phase key listener for rebinding; blocks the game from seeing the key
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.isOpen || !this.rebinding) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.code === 'Escape') {
          this.cancelRebind();
          return;
        }
        if (e.code === 'F5' || e.code === 'F12') return;
        if (e.repeat) return;
        const name = this.rebinding;
        const existing = (Object.keys(this.prefs.bindings) as BindingName[]).find(
          (k) => k !== name && this.prefs.bindings[k] === e.code,
        );
        if (existing) this.prefs.bindings[existing] = this.prefs.bindings[name];
        this.prefs.bindings[name] = e.code;
        this.finishRebind();
        this.callbacks.onChange(this.clonePrefs(), 'bindings');
        this.callbacks.onSound('uiConfirm');
      },
      true,
    );
    // swallow mouse presses while listening so a click cannot leak to the game
    window.addEventListener('mousedown', this.onMouseRebind, true);
  }

  private onMouseRebind = (e: MouseEvent): void => {
    if (!this.isOpen || !this.rebinding) return;
    e.preventDefault();
    e.stopPropagation();
  };

  private clonePrefs(): Preferences {
    return { ...this.prefs, bindings: { ...this.prefs.bindings } };
  }

  private commit(changed: string): void {
    this.callbacks.onChange(this.clonePrefs(), changed);
  }

  private beginRebind(name: BindingName): void {
    if (this.rebinding) this.cancelRebind();
    this.rebinding = name;
    this.prefs.bindings = { ...this.prefs.bindings };
    for (const [n, btn] of this.bindingButtons) {
      if (n === name) {
        btn.textContent = 'PRESS A KEY…';
        btn.classList.add('is-listening');
      } else {
        btn.textContent = formatKey(this.prefs.bindings[n]);
        btn.classList.remove('is-listening');
      }
    }
  }

  private finishRebind(): void {
    this.rebinding = null;
    this.syncBindingButtons();
  }

  private cancelRebind(): void {
    this.rebinding = null;
    this.syncBindingButtons();
  }

  private syncBindingButtons(): void {
    for (const [name, btn] of this.bindingButtons) {
      btn.textContent = formatKey(this.prefs.bindings[name]);
      btn.classList.remove('is-listening');
    }
  }

  private syncControls(): void {
    const q = this.element.querySelector('#set-quality') as HTMLSelectElement;
    q.value = this.prefs.quality;
    (this.element.querySelector('#set-fov') as HTMLInputElement).value = String(this.prefs.fov);
    (this.element.querySelector('#set-sens') as HTMLInputElement).value = String(this.prefs.sensitivity);
    (this.element.querySelector('#set-master') as HTMLInputElement).value = String(this.prefs.masterVolume);
    (this.element.querySelector('#set-ambient') as HTMLInputElement).value = String(this.prefs.ambientVolume);
    (this.element.querySelector('#set-sfx') as HTMLInputElement).value = String(this.prefs.sfxVolume);
    (this.element.querySelector('#set-invert') as HTMLInputElement).checked = this.prefs.invertY;
    (this.element.querySelector('#set-mute') as HTMLInputElement).checked = this.prefs.muted;
    const setOut = (key: string, text: string): void => {
      const out = this.element.querySelector(`[data-out="${key}"]`) as HTMLElement | null;
      if (out) out.textContent = text;
    };
    setOut('fov', `${Math.round(this.prefs.fov)}°`);
    setOut('sens', `${this.prefs.sensitivity.toFixed(2)}×`);
    setOut('master', `${Math.round(this.prefs.masterVolume * 100)}%`);
    setOut('ambient', `${Math.round(this.prefs.ambientVolume * 100)}%`);
    setOut('sfx', `${Math.round(this.prefs.sfxVolume * 100)}%`);
    this.syncBindingButtons();
  }

  open(): void {
    const current = this.callbacks.getPrefs();
    this.prefs = { ...current, bindings: { ...current.bindings } };
    this.isOpen = true;
    this.rebinding = null;
    this.syncControls();
    this.element.classList.add('is-open');
  }

  close(): void {
    this.isOpen = false;
    this.rebinding = null;
    this.element.classList.remove('is-open');
  }

  get opened(): boolean {
    return this.isOpen;
  }

  get isRebinding(): boolean {
    return this.rebinding !== null;
  }

  /** Used by tests to click a binding without a real pointer. */
  debugBindings(): KeyBindings {
    return { ...this.prefs.bindings };
  }

  dispose(): void {
    window.removeEventListener('mousedown', this.onMouseRebind, true);
    this.element.remove();
  }
}

export const DEFAULT_BINDING_INFO = { labels: BINDING_LABELS, defaults: DEFAULT_BINDINGS };
