import {
  PRESET_DESCRIPTIONS,
  PRESET_LABELS,
  randomSeed,
  sanitizeSeed,
  type GeneratorConfig,
  type KeyBindings,
  type WorldPreset,
} from '../core/GameState';
import type { SaveSlot } from '../persistence/SaveManager';
import { DIMENSIONS } from '../world/DimensionConfigs';
import {
  dimensionCode,
  dimensionName,
  escapeHtml,
  formatDate,
  formatKey,
  formatPlayTime,
} from './dom';

export interface WorldInfoData {
  seed: string;
  presetLabel: string;
  presetDescription: string;
  config: GeneratorConfig;
  dimensionName: string;
  dimensionCode: string;
  dimensionSubtitle: string;
  energy: number;
  maxEnergy: number;
  level: number;
  insight: number;
  discoveries: number;
  total: number;
  fragments: number;
  playSeconds: number;
  unresolved: Array<{ dimension: number; name: string; remaining: number; total: number }>;
  stats: {
    motesCollected: number;
    matterSpawned: number;
    matterDestroyed: number;
    matterTransformed: number;
    gravitySeconds: number;
    portalsUsed: number;
    distanceTraveled: number;
    dimensionsVisited: number;
  };
}

export interface BriefingData {
  firstTime: boolean;
  bindings: KeyBindings;
  seed: string;
  dimensionName: string;
  note?: string;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export interface MainMenuCallbacks {
  getSlots: () => SaveSlot[];
  getActiveSlotId: () => string | null;
  getNotice: () => string | null;
  getWorldInfo: () => WorldInfoData | null;
  getSeedDefaults: () => GeneratorConfig;
  onContinue: (slotId: string) => ActionResult;
  onNewUniverse: (config: GeneratorConfig) => ActionResult;
  onLoadSlot: (slotId: string) => ActionResult;
  onDeleteSlot: (slotId: string) => void;
  onSaveToSlot: (slotId: string) => ActionResult;
  onResume: () => void;
  onExitToMain: () => void;
  onOpenSettings: () => void;
  onRegenerate: (config: GeneratorConfig) => void;
  onEnterVoid: () => void;
  onUiSound: (name: 'ui' | 'uiConfirm' | 'deny') => void;
}

type Screen = 'main' | 'genesis' | 'load' | 'credits' | 'pause' | 'save' | 'worldinfo' | 'briefing';

const SLOT_IDS = ['slot-1', 'slot-2', 'slot-3'];

/**
 * All menu surfaces: title, genesis form, load/delete, save picker, pause,
 * world info, credits and the entry briefing/controls overlay.
 */
export class MainMenu {
  private screen: Screen | null = null;
  private genesis: GeneratorConfig;
  private genesisError = '';
  private loadError = '';
  private saveError = '';
  private status: { text: string; kind: 'ok' | 'warn' } | null = null;
  private pendingDeleteId: string | null = null;
  private pendingOverwriteId: string | null = null;
  private pendingRegen = false;
  private briefing: BriefingData | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly callbacks: MainMenuCallbacks,
  ) {
    this.genesis = { ...callbacks.getSeedDefaults() };
    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('input', this.onInput);
    this.root.addEventListener('change', this.onInput);
  }

  get currentScreen(): Screen | null {
    return this.screen;
  }

  // ------------------------------------------------------------------ screens

  showMain(): void {
    this.screen = 'main';
    this.loadError = '';
    this.pendingDeleteId = null;
    this.pendingOverwriteId = null;
    this.pendingRegen = false;
    this.status = null;
    this.render();
  }

  showMainError(message: string): void {
    this.screen = 'main';
    this.loadError = message;
    this.pendingDeleteId = null;
    this.pendingOverwriteId = null;
    this.pendingRegen = false;
    this.status = null;
    this.render();
  }

  showPause(status?: { text: string; kind: 'ok' | 'warn' }): void {
    this.screen = 'pause';
    this.status = status ?? null;
    this.saveError = '';
    this.pendingOverwriteId = null;
    this.render();
  }

  showBriefing(data: BriefingData): void {
    this.briefing = data;
    this.screen = 'briefing';
    this.render();
  }

  hide(): void {
    this.screen = null;
    this.root.classList.add('is-hidden');
    this.root.innerHTML = '';
  }

  refresh(): void {
    if (this.screen) this.render();
  }

  private openGenesis(): void {
    const defaults = this.callbacks.getSeedDefaults();
    this.genesis = { ...defaults, seed: randomSeed() };
    this.genesisError = '';
    this.screen = 'genesis';
    this.render();
  }

  private render(): void {
    if (!this.screen) {
      this.hide();
      return;
    }
    this.root.classList.remove('is-hidden');
    this.root.dataset.screen = this.screen;
    let html = '';
    switch (this.screen) {
      case 'main':
        html = this.renderMain();
        break;
      case 'genesis':
        html = this.renderGenesis();
        break;
      case 'load':
        html = this.renderLoad();
        break;
      case 'credits':
        html = this.renderCredits();
        break;
      case 'pause':
        html = this.renderPause();
        break;
      case 'save':
        html = this.renderSave();
        break;
      case 'worldinfo':
        html = this.renderWorldInfo();
        break;
      case 'briefing':
        html = this.renderBriefing();
        break;
    }
    this.root.innerHTML = html;
  }

  // ------------------------------------------------------------------ main

  private renderMain(): string {
    const latest = [...this.callbacks.getSlots()].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
    const notice = this.callbacks.getNotice();
    const continueBtn = latest
      ? `<button type="button" class="menu-btn menu-btn--primary" data-action="continue">
           <span class="mb-label">CONTINUE</span>
           <span class="mb-meta">${escapeHtml(latest.name)} · ${escapeHtml(latest.data.seed)} · ${escapeHtml(formatPlayTime(latest.data.playSeconds))}</span>
         </button>`
      : `<button type="button" class="menu-btn menu-btn--primary" disabled>
           <span class="mb-label">CONTINUE</span>
           <span class="mb-meta">No signal recorded</span>
         </button>`;
    return `
      <div class="menu-screen menu-screen--main">
        <div class="menu-corner">VOID / SIMULATION 1.0 · LOCAL</div>
        <div class="main-panel">
          <div class="title-block">
            <span class="eyebrow">AN ARTIFICIAL UNIVERSE</span>
            <h1 class="game-title">THE VOID</h1>
            <p class="title-tagline">Gravity is a language. Matter is a sentence.<br />No one is here to translate.</p>
          </div>
          ${notice ? `<div class="notice-banner"><span class="notice-mark">!</span><span>${escapeHtml(notice)}</span></div>` : ''}
          ${this.loadError ? `<div class="form-error">${escapeHtml(this.loadError)}</div>` : ''}
          <nav class="menu-list" aria-label="Main menu">
            ${continueBtn}
            <button type="button" class="menu-btn" data-action="open-genesis">
              <span class="mb-label">NEW UNIVERSE</span>
              <span class="mb-meta">Choose a seed and compose a new cosmos</span>
            </button>
            <button type="button" class="menu-btn" data-action="open-load">
              <span class="mb-label">LOAD UNIVERSE</span>
              <span class="mb-meta">${this.callbacks.getSlots().length} of 3 records</span>
            </button>
            <button type="button" class="menu-btn" data-action="open-settings">
              <span class="mb-label">SETTINGS</span>
              <span class="mb-meta">Display, audio, controls</span>
            </button>
            <button type="button" class="menu-btn" data-action="open-credits">
              <span class="mb-label">CREDITS</span>
              <span class="mb-meta">What this place is made of</span>
            </button>
          </nav>
        </div>
        <div class="menu-foot menu-foot--left">
          <span>FIRST PERSON · PROCEDURAL · OFFLINE</span>
          <span>THREE.JS / WEB AUDIO</span>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ genesis

  private sliderHtml(
    id: keyof Pick<GeneratorConfig, 'structureDensity' | 'anomalyFrequency' | 'driftSpeed' | 'matterDensity'>,
    label: string,
    min: number,
    max: number,
    step: number,
    hint: string,
  ): string {
    const value = this.genesis[id];
    return `
      <div class="range-row">
        <div class="range-head">
          <label for="gen-${id}">${escapeHtml(label)}</label>
          <output data-gen-out="${id}">${value.toFixed(2)}×</output>
        </div>
        <input id="gen-${id}" data-gen="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" />
        <span class="range-hint">${escapeHtml(hint)}</span>
      </div>`;
  }

  private renderGenesis(): string {
    const g = this.genesis;
    const slotsFull = this.callbacks.getSlots().length >= 3;
    const presetCards = (Object.keys(PRESET_LABELS) as WorldPreset[])
      .map(
        (preset) => `
          <button type="button" class="preset-card ${g.preset === preset ? 'is-selected' : ''}" data-action="pick-preset" data-preset="${preset}" aria-pressed="${g.preset === preset}">
            <span class="preset-index">0${Object.keys(PRESET_LABELS).indexOf(preset) + 1}</span>
            <span class="preset-name">${escapeHtml(PRESET_LABELS[preset])}</span>
            <span class="preset-desc">${escapeHtml(PRESET_DESCRIPTIONS[preset])}</span>
          </button>`,
      )
      .join('');
    return `
      <div class="menu-screen menu-screen--panel">
        <div class="large-panel genesis-panel">
          <header class="panel-head">
            <div>
              <span class="eyebrow">GENESIS PARAMETERS</span>
              <h2>NEW UNIVERSE</h2>
            </div>
            <button type="button" class="btn btn-ghost" data-action="back-main">← BACK</button>
          </header>
          <div class="genesis-body">
            <div class="genesis-col">
              <div class="field-block">
                <label class="field-label" for="gen-seed">UNIVERSE SEED</label>
                <div class="seed-row">
                  <input id="gen-seed" class="text-input" type="text" value="${escapeHtml(g.seed)}" maxlength="24" spellcheck="false" autocomplete="off" aria-describedby="seed-hint" />
                  <button type="button" class="btn btn-ghost" data-action="reroll-seed">REROLL</button>
                </div>
                <span class="range-hint" id="seed-hint">Same seed, preset and parameters always compose the same universe. A–Z, 0–9, dash.</span>
              </div>
              <div class="field-block">
                <span class="field-label">ENVIRONMENT PRESET</span>
                <div class="preset-grid">${presetCards}</div>
              </div>
            </div>
            <div class="genesis-col">
              <div class="field-block">
                <span class="field-label">PHYSICAL PARAMETERS</span>
                ${this.sliderHtml('structureDensity', 'Structure density', 0.5, 1.5, 0.05, 'How many structures the preset kit places around the disc.')}
                ${this.sliderHtml('anomalyFrequency', 'Anomaly frequency', 0.5, 1.5, 0.05, 'More signals and hidden echoes per dimension.')}
                ${this.sliderHtml('driftSpeed', 'Drift speed', 0.2, 2, 0.05, 'Speed of slow background motion: rings, shards, dust.')}
                ${this.sliderHtml('matterDensity', 'Matter density', 0.5, 1.5, 0.05, 'Amount of manipulable matter and resonance motes.')}
              </div>
              <div class="composition-note">
                <span class="hud-label">COMPOSITION</span>
                <p>THRESHOLD holds the Origin Core and three rifts. Beyond them wait Crimson Reach, Violet Lattice and Cyan Fold. Each has its own gravity, light, geometry and voice.</p>
              </div>
            </div>
          </div>
          ${slotsFull ? `<div class="notice-banner notice-banner--warn"><span class="notice-mark">!</span><span>All three save slots are in use. Delete a record in LOAD UNIVERSE before starting a new universe.</span></div>` : ''}
          ${this.genesisError ? `<div class="form-error">${escapeHtml(this.genesisError)}</div>` : ''}
          <footer class="panel-foot">
            <span class="foot-note">${slotsFull ? 'NO FREE SLOT' : 'A FREE SAVE SLOT WILL BE ASSIGNED'}</span>
            <button type="button" class="btn btn-primary btn-large" data-action="start-universe" ${slotsFull ? 'disabled' : ''}>INITIALIZE UNIVERSE</button>
          </footer>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ slots

  private slotStats(slot: SaveSlot): string {
    const d = slot.data;
    return `${dimensionCode(d.dimension)} ${dimensionName(d.dimension)} · ${Math.round(d.energy)}/${Math.round(d.maxEnergy)} reserve · ${d.progression.discoveries.length} signals`;
  }

  private renderLoad(): string {
    const slots = this.callbacks.getSlots();
    const cards =
      slots.length === 0
        ? `<div class="empty-state"><span class="eyebrow">NO RECORDS</span><p>No universes are recorded on this device. Start one from NEW UNIVERSE.</p></div>`
        : slots
            .map((slot) => {
              const d = slot.data;
              const active = this.callbacks.getActiveSlotId() === slot.id;
              const confirming = this.pendingDeleteId === slot.id;
              return `
                <article class="slot-card ${active ? 'is-active' : ''}">
                  <div class="slot-main">
                    <div class="slot-title-row">
                      <span class="slot-name">${escapeHtml(slot.name)}</span>
                      ${active ? '<span class="slot-badge">CURRENT</span>' : ''}
                      <span class="slot-date">${escapeHtml(formatDate(slot.updatedAt))}</span>
                    </div>
                    <div class="slot-seed">SEED ${escapeHtml(d.seed)} <span class="dot">·</span> ${escapeHtml(PRESET_LABELS[d.config.preset] ?? d.config.preset)}</div>
                    <div class="slot-meta">${escapeHtml(this.slotStats(slot))}</div>
                    <div class="slot-meta slot-meta--dim">${escapeHtml(formatPlayTime(d.playSeconds))} elapsed · ${d.progression.achievements.length} achievements · ${d.progression.discoveries.filter((id) => id.startsWith('landmark') || id === 'core:0').length} landmarks</div>
                  </div>
                  <div class="slot-actions">
                    ${
                      confirming
                        ? `<span class="confirm-label">Delete this record permanently?</span>
                           <button type="button" class="btn btn-danger" data-action="confirm-delete" data-slot="${slot.id}">CONFIRM DELETE</button>
                           <button type="button" class="btn btn-ghost" data-action="cancel-delete">KEEP</button>`
                        : `<button type="button" class="btn btn-primary" data-action="load-slot" data-slot="${slot.id}">LOAD</button>
                           <button type="button" class="btn btn-ghost btn-small" data-action="ask-delete" data-slot="${slot.id}">DELETE</button>`
                    }
                  </div>
                </article>`;
            })
            .join('');
    return `
      <div class="menu-screen menu-screen--panel">
        <div class="large-panel">
          <header class="panel-head">
            <div>
              <span class="eyebrow">ARCHIVE</span>
              <h2>LOAD UNIVERSE</h2>
            </div>
            <button type="button" class="btn btn-ghost" data-action="back-main">← BACK</button>
          </header>
          ${this.loadError ? `<div class="form-error">${escapeHtml(this.loadError)}</div>` : ''}
          <div class="slot-list">${cards}</div>
          <footer class="panel-foot panel-foot--right">
            <span class="foot-note">Saves are validated on read. Damaged data is copied to a backup, never silently erased.</span>
          </footer>
        </div>
      </div>`;
  }

  private renderSave(): string {
    const slots = this.callbacks.getSlots();
    const activeId = this.callbacks.getActiveSlotId();
    const cards = SLOT_IDS.map((id) => {
      const slot = slots.find((s) => s.id === id) ?? null;
      const overwrite = this.pendingOverwriteId === id && slot !== null;
      const name = slot ? slot.name : `UNIVERSE ${['I', 'II', 'III'][Number(id.slice(-1)) - 1]}`;
      if (!slot) {
        return `
          <article class="slot-card slot-card--empty">
            <div class="slot-main">
              <div class="slot-title-row"><span class="slot-name">${name}</span><span class="slot-badge slot-badge--muted">EMPTY</span></div>
              <div class="slot-meta">No record yet. Save this universe here.</div>
            </div>
            <div class="slot-actions"><button type="button" class="btn btn-primary" data-action="save-slot" data-slot="${id}">SAVE HERE</button></div>
          </article>`;
      }
      const d = slot.data;
      return `
        <article class="slot-card ${activeId === id ? 'is-active' : ''}">
          <div class="slot-main">
            <div class="slot-title-row">
              <span class="slot-name">${escapeHtml(name)}</span>
              ${activeId === id ? '<span class="slot-badge">CURRENT</span>' : ''}
              <span class="slot-date">${escapeHtml(formatDate(slot.updatedAt))}</span>
            </div>
            <div class="slot-seed">SEED ${escapeHtml(d.seed)} <span class="dot">·</span> ${escapeHtml(PRESET_LABELS[d.config.preset] ?? d.config.preset)}</div>
            <div class="slot-meta">${escapeHtml(this.slotStats(slot))}</div>
          </div>
          <div class="slot-actions">
            ${
              overwrite
                ? `<span class="confirm-label">Overwrite ${escapeHtml(name)}? Its current record will be replaced.</span>
                   <button type="button" class="btn btn-danger" data-action="save-slot" data-slot="${id}">CONFIRM OVERWRITE</button>
                   <button type="button" class="btn btn-ghost" data-action="cancel-overwrite">CANCEL</button>`
                : `<button type="button" class="btn btn-primary" data-action="save-slot" data-slot="${id}">${activeId === id ? 'SAVE' : 'OVERWRITE'}</button>`
            }
          </div>
        </article>`;
    }).join('');
    return `
      <div class="menu-screen menu-screen--panel">
        <div class="large-panel">
          <header class="panel-head">
            <div>
              <span class="eyebrow">WRITE RECORD</span>
              <h2>SAVE UNIVERSE</h2>
            </div>
            <button type="button" class="btn btn-ghost" data-action="back-pause">← BACK</button>
          </header>
          ${this.saveError ? `<div class="form-error">${escapeHtml(this.saveError)}</div>` : ''}
          <div class="slot-list">${cards}</div>
          <footer class="panel-foot panel-foot--right"><span class="foot-note">Overwriting a slot replaces its record. The game never deletes progress without a confirmation.</span></footer>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ credits

  private renderCredits(): string {
    return `
      <div class="menu-screen menu-screen--panel">
        <div class="large-panel credits-panel">
          <header class="panel-head">
            <div>
              <span class="eyebrow">COLOPHON</span>
              <h2>CREDITS</h2>
            </div>
            <button type="button" class="btn btn-ghost" data-action="back-main">← BACK</button>
          </header>
          <div class="credits-body">
            <p class="credits-lead">THE VOID is a self-contained, offline-first experiment. It ships no textures, models, music or sound files. Every shape is generated in code, and every sound is synthesized live.</p>
            <div class="credits-grid">
              <div><span class="hud-label">ENGINE</span><p>Three.js for WebGL rendering. Post-processing chain with SSAO, UnrealBloom and ACES tone mapping. WebGL2 required.</p></div>
              <div><span class="hud-label">LANGUAGE</span><p>TypeScript in strict mode. Vite for development and production builds. No UI framework.</p></div>
              <div><span class="hud-label">SOUND</span><p>Web Audio API oscillators, filtered noise and scheduled envelopes. All beds, drones and effects are procedural.</p></div>
              <div><span class="hud-label">PERSISTENCE</span><p>Versioned save slots in localStorage with validation and quarantine backups for damaged data.</p></div>
              <div><span class="hud-label">WORLD</span><p>Four dimensions from one seed. Threshold, Crimson Reach, Violet Lattice, Cyan Fold. Same seed and parameters, same universe.</p></div>
              <div><span class="hud-label">INTENT</span><p>No civilization. No ordinary ground. Enter an unfamiliar universe and leave with a few fragments of what it was for.</p></div>
            </div>
            <p class="credits-foot">Built as a complete local game. No accounts, no network calls, no telemetry.</p>
          </div>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ pause

  private renderPause(): string {
    const info = this.callbacks.getWorldInfo();
    return `
      <div class="menu-screen menu-screen--pause">
        <div class="pause-panel">
          <span class="eyebrow">SIMULATION HELD</span>
          <h2>PAUSED</h2>
          ${info ? `<p class="pause-meta">${escapeHtml(info.seed)} · ${escapeHtml(info.dimensionCode)} ${escapeHtml(info.dimensionName)} · ${escapeHtml(info.presetLabel)}</p>` : ''}
          ${this.status ? `<div class="menu-status menu-status--${this.status.kind}">${escapeHtml(this.status.text)}</div>` : ''}
          <div class="pause-actions">
            <button type="button" class="menu-btn menu-btn--primary" data-action="resume"><span class="mb-label">RESUME</span><span class="mb-meta">Return to the simulation</span></button>
            <button type="button" class="menu-btn" data-action="pause-save"><span class="mb-label">SAVE UNIVERSE</span><span class="mb-meta">Write to a save slot</span></button>
            <button type="button" class="menu-btn" data-action="pause-info"><span class="mb-label">WORLD INFO</span><span class="mb-meta">Seed, parameters, field records</span></button>
            <button type="button" class="menu-btn" data-action="pause-settings"><span class="mb-label">SETTINGS</span><span class="mb-meta">Display, audio, controls</span></button>
            <button type="button" class="menu-btn" data-action="pause-exit"><span class="mb-label">SAVE &amp; RETURN TO MENU</span><span class="mb-meta">Autosaves this universe first</span></button>
          </div>
          <p class="pause-foot">Progress also autosaves every 20 seconds while you play.</p>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ world info

  private renderWorldInfo(): string {
    const info = this.callbacks.getWorldInfo();
    if (!info) {
      return `
        <div class="menu-screen menu-screen--panel"><div class="large-panel"><header class="panel-head"><div><span class="eyebrow">WORLD INFO</span><h2>NO ACTIVE UNIVERSE</h2></div><button type="button" class="btn btn-ghost" data-action="back-pause">← BACK</button></header></div></div>`;
    }
    const unresolvedHtml = info.unresolved
      .map(
        (u) => `<li class="${u.remaining === 0 ? 'is-complete' : ''}"><span class="ui-code">D-0${u.dimension}</span><span class="ui-name">${escapeHtml(u.name)}</span><span class="ui-remain">${u.remaining === 0 ? 'complete' : `${u.remaining} of ${u.total} unresolved`}</span></li>`,
      )
      .join('');
    const cfg = info.config;
    return `
      <div class="menu-screen menu-screen--panel">
        <div class="large-panel info-panel">
          <header class="panel-head">
            <div>
              <span class="eyebrow">FIELD INSTRUMENT READOUT</span>
              <h2>WORLD INFO</h2>
            </div>
            <button type="button" class="btn btn-ghost" data-action="back-pause">← BACK</button>
          </header>
          <div class="info-body">
            <div class="info-grid">
              <section class="info-card info-card--seed">
                <span class="hud-label">SEED</span>
                <div class="info-seed">${escapeHtml(info.seed)}</div>
                <div class="info-row"><span>Preset</span><b>${escapeHtml(info.presetLabel)}</b></div>
                <div class="info-row"><span>Location</span><b>${escapeHtml(info.dimensionCode)} ${escapeHtml(info.dimensionName)}</b></div>
                <div class="info-row"><span>Reserve</span><b>${Math.round(info.energy)} / ${Math.round(info.maxEnergy)}</b></div>
                <div class="info-row"><span>Resonance</span><b>Level ${info.level} · ${info.insight} insight</b></div>
                <div class="info-row"><span>Elapsed</span><b>${escapeHtml(formatPlayTime(info.playSeconds))}</b></div>
              </section>
              <section class="info-card">
                <span class="hud-label">GENERATION PARAMETERS</span>
                <div class="info-row"><span>Structure density</span><b>${cfg.structureDensity.toFixed(2)}×</b></div>
                <div class="info-row"><span>Anomaly frequency</span><b>${cfg.anomalyFrequency.toFixed(2)}×</b></div>
                <div class="info-row"><span>Drift speed</span><b>${cfg.driftSpeed.toFixed(2)}×</b></div>
                <div class="info-row"><span>Matter density</span><b>${cfg.matterDensity.toFixed(2)}×</b></div>
                <p class="info-note">${escapeHtml(info.presetDescription)}</p>
              </section>
              <section class="info-card">
                <span class="hud-label">FIELD RECORD</span>
                <div class="info-row"><span>Signals discovered</span><b>${info.discoveries} / ${info.total}</b></div>
                <div class="info-row"><span>Origin fragments</span><b>${info.fragments}</b></div>
                <div class="info-row"><span>Motes harvested</span><b>${info.stats.motesCollected}</b></div>
                <div class="info-row"><span>Matter forged / shattered</span><b>${info.stats.matterSpawned} / ${info.stats.matterDestroyed}</b></div>
                <div class="info-row"><span>Matter made resonant</span><b>${info.stats.matterTransformed}</b></div>
                <div class="info-row"><span>Field time</span><b>${Math.round(info.stats.gravitySeconds)} s</b></div>
                <div class="info-row"><span>Rift crossings</span><b>${info.stats.portalsUsed}</b></div>
                <div class="info-row"><span>Distance walked</span><b>${Math.round(info.stats.distanceTraveled)} m</b></div>
                <div class="info-row"><span>Dimensions visited</span><b>${info.stats.dimensionsVisited} of 4</b></div>
              </section>
              <section class="info-card">
                <span class="hud-label">UNRESOLVED SIGNALS</span>
                <ul class="unresolved-list">${unresolvedHtml}</ul>
              </section>
            </div>
            <section class="regen-box ${this.pendingRegen ? 'is-confirming' : ''}">
              ${
                this.pendingRegen
                  ? `<div><b>Regenerate this universe from the same seed and parameters?</b><span>This replaces all progress in the current save slot with a fresh start. Discoveries, abilities and world changes will be lost.</span></div>
                     <div class="regen-actions"><button type="button" class="btn btn-danger" data-action="regen-confirm">CONFIRM REGENERATE</button><button type="button" class="btn btn-ghost" data-action="regen-cancel">CANCEL</button></div>`
                  : `<div><b>Regenerate from this seed</b><span>Recompose the current universe with the same parameters and reset this run. Useful for seeing the composition again from the start.</span></div>
                     <div class="regen-actions"><button type="button" class="btn btn-ghost" data-action="regen-ask">REGENERATE…</button></div>`
              }
            </section>
          </div>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ briefing

  private renderBriefing(): string {
    const b = this.briefing;
    if (!b) return '';
    const key = (code: string): string => `<span class="keycap-inline">${escapeHtml(formatKey(code))}</span>`;
    const kb = b.bindings;
    return `
      <div class="menu-screen menu-screen--briefing">
        <div class="briefing-panel">
          <span class="eyebrow">${b.firstTime ? 'ENTRY PROTOCOL' : 'SIGNAL ACQUIRED'}</span>
          <h1>${b.firstTime ? 'YOU ARE INSIDE THE VOID' : 'THE VOID WAITS'}</h1>
          <p class="briefing-lead">${
            b.firstTime
              ? 'An artificial universe with no civilization and no explanation. A crimson core hangs above the Threshold. Matter drifts around you. Learn its physics, attune what you find, and cross the rifts.'
              : 'Click below to capture the mouse and return to the simulation. The controls are listed for reference.'
          }</p>
          <div class="briefing-key">
            <span class="keycap-inline">MOUSE</span> LOOK <i>·</i>
            ${key(kb.forward)} ${key(kb.left)} ${key(kb.back)} ${key(kb.right)} MOVE <i>·</i>
            ${key(kb.sprint)} SPRINT <i>·</i> ${key(kb.jump)} JUMP <i>·</i> ${key(kb.interact)} ATTUNE / ENTER
          </div>
          <div class="briefing-grid">
            <div class="briefing-card">
              <span class="hud-label">GRAVITY WELL <em>LMB</em></span>
              <p>Aim at matter and hold <span class="keycap-inline">LMB</span> to open a field. ${key(kb.cycleMode)} cycles <b>attract</b>, <b>repel</b> and (once unlocked) <b>orbit</b>. ${key(kb.forceDown)} / ${key(kb.forceUp)} change force. ${key(kb.radiusDown)} / ${key(kb.radiusUp)} change field radius. Hold a body in the field to make it resonant.</p>
            </div>
            <div class="briefing-card">
              <span class="hud-label">ABILITIES <em>${key(kb.cycleAbility)}</em></span>
              <p><b>Harvest</b> draws nearby motes to you. <b>Forge</b> condenses new matter. <b>Disrupt</b> shatters aimed matter into loose motes. New abilities unlock as you record discoveries. Watch the reserve at the lower left.</p>
            </div>
            <div class="briefing-card">
              <span class="hud-label">THE SENSOR</span>
              <p>The small indicator at the top of your view points toward unresolved signals. Hidden anomalies only manifest when you come close. Attune cores, landmarks and anomalies with ${key(kb.interact)}. Rifts are activated the same way.</p>
            </div>
            <div class="briefing-card">
              <span class="hud-label">RECORDS</span>
              <p>${key(kb.journal)} opens the discovery journal. <span class="keycap-inline">ESC</span> pauses and releases the mouse. Your progress autosaves to the active slot.</p>
            </div>
          </div>
          <div class="briefing-foot">
            <span class="briefing-seed">SEED ${escapeHtml(b.seed)} <i>·</i> ${escapeHtml(b.dimensionName)}</span>
            <button type="button" class="btn btn-primary btn-large" data-action="enter-void" id="enter-void-btn">${b.firstTime ? 'ENTER THE VOID' : 'RESUME SIGNAL'}</button>
          </div>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ events

  private onClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement;
    const actionEl = target.closest<HTMLElement>('[data-action]');
    if (!actionEl || actionEl.hasAttribute('disabled')) return;
    const action = actionEl.dataset.action ?? '';
    const slotId = actionEl.dataset.slot ?? '';
    this.handleAction(action, slotId, actionEl.dataset.preset ?? '');
  };

  private handleAction(action: string, slotId: string, preset: string): void {
    const cb = this.callbacks;
    switch (action) {
      case 'continue': {
        const latest = [...cb.getSlots()].sort((a, b) => b.updatedAt - a.updatedAt)[0];
        if (!latest) return;
        cb.onUiSound('uiConfirm');
        const result = cb.onContinue(latest.id);
        if (!result.ok) {
          this.loadError = result.error ?? 'The universe could not be loaded.';
          this.render();
        }
        break;
      }
      case 'open-genesis':
        cb.onUiSound('ui');
        this.openGenesis();
        break;
      case 'open-load':
        cb.onUiSound('ui');
        this.screen = 'load';
        this.loadError = '';
        this.pendingDeleteId = null;
        this.render();
        break;
      case 'open-settings':
        cb.onUiSound('ui');
        cb.onOpenSettings();
        break;
      case 'open-credits':
        cb.onUiSound('ui');
        this.screen = 'credits';
        this.render();
        break;
      case 'back-main':
        cb.onUiSound('ui');
        this.showMain();
        break;
      case 'reroll-seed':
        cb.onUiSound('ui');
        this.genesis.seed = randomSeed();
        this.genesisError = '';
        this.render();
        break;
      case 'pick-preset':
        cb.onUiSound('ui');
        if (preset in PRESET_LABELS) this.genesis.preset = preset as WorldPreset;
        this.render();
        break;
      case 'start-universe': {
        const seed = sanitizeSeed(this.genesis.seed);
        if (seed.length < 2) {
          this.genesisError = 'Enter a seed with at least 2 letters or digits.';
          cb.onUiSound('deny');
          this.render();
          return;
        }
        this.genesis.seed = seed;
        cb.onUiSound('uiConfirm');
        const result = cb.onNewUniverse({ ...this.genesis, seed });
        if (!result.ok) {
          this.genesisError = result.error ?? 'The universe could not be created.';
          this.render();
        }
        break;
      }
      case 'load-slot': {
        cb.onUiSound('uiConfirm');
        const result = cb.onLoadSlot(slotId);
        if (!result.ok) {
          this.loadError = result.error ?? 'That record could not be loaded.';
          this.render();
        }
        break;
      }
      case 'ask-delete':
        cb.onUiSound('ui');
        this.pendingDeleteId = slotId;
        this.render();
        break;
      case 'cancel-delete':
        cb.onUiSound('ui');
        this.pendingDeleteId = null;
        this.render();
        break;
      case 'confirm-delete':
        cb.onUiSound('uiConfirm');
        cb.onDeleteSlot(slotId);
        this.pendingDeleteId = null;
        this.loadError = '';
        this.render();
        break;
      case 'resume':
        cb.onUiSound('ui');
        cb.onResume();
        break;
      case 'pause-save':
        cb.onUiSound('ui');
        this.screen = 'save';
        this.pendingOverwriteId = null;
        this.saveError = '';
        this.status = null;
        this.render();
        break;
      case 'back-pause':
        cb.onUiSound('ui');
        this.showPause();
        break;
      case 'pause-info':
        cb.onUiSound('ui');
        this.screen = 'worldinfo';
        this.pendingRegen = false;
        this.status = null;
        this.render();
        break;
      case 'pause-settings':
        cb.onUiSound('ui');
        cb.onOpenSettings();
        break;
      case 'pause-exit':
        cb.onUiSound('ui');
        cb.onExitToMain();
        break;
      case 'save-slot': {
        const exists = cb.getSlots().some((s) => s.id === slotId);
        if (exists && this.pendingOverwriteId !== slotId) {
          cb.onUiSound('ui');
          this.pendingOverwriteId = slotId;
          this.saveError = '';
          this.render();
          return;
        }
        cb.onUiSound('uiConfirm');
        const result = cb.onSaveToSlot(slotId);
        if (result.ok) {
          const slot = cb.getSlots().find((s) => s.id === slotId);
          const name = slot ? slot.name : slotId;
          this.showPause({ text: `Saved to ${name}.`, kind: 'ok' });
        } else {
          this.saveError = result.error ?? 'The save could not be written.';
          this.pendingOverwriteId = null;
          this.render();
        }
        break;
      }
      case 'cancel-overwrite':
        cb.onUiSound('ui');
        this.pendingOverwriteId = null;
        this.render();
        break;
      case 'regen-ask':
        cb.onUiSound('ui');
        this.pendingRegen = true;
        this.render();
        break;
      case 'regen-cancel':
        cb.onUiSound('ui');
        this.pendingRegen = false;
        this.render();
        break;
      case 'regen-confirm': {
        const info = cb.getWorldInfo();
        if (!info) return;
        cb.onUiSound('uiConfirm');
        this.pendingRegen = false;
        cb.onRegenerate(info.config);
        break;
      }
      case 'enter-void':
        cb.onUiSound('uiConfirm');
        cb.onEnterVoid();
        break;
      default:
        break;
    }
  }

  private onInput = (event: Event): void => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.id === 'gen-seed') {
      const cleaned = sanitizeSeed(target.value);
      if (cleaned !== target.value) target.value = cleaned;
      this.genesis.seed = cleaned;
      return;
    }
    const key = target.dataset.gen as keyof GeneratorConfig | undefined;
    if (key && key !== 'seed' && key !== 'preset') {
      const value = Number(target.value);
      if (Number.isFinite(value)) {
        (this.genesis[key] as number) = value;
        const out = this.root.querySelector(`[data-gen-out="${key}"]`) as HTMLElement | null;
        if (out) out.textContent = `${value.toFixed(2)}×`;
      }
    }
  };

  /** Read-only view of the genesis draft (used by automated checks). */
  debugGenesis(): GeneratorConfig {
    return { ...this.genesis };
  }
}

export function dimensionLabel(id: number): string {
  const def = DIMENSIONS[id as 0 | 1 | 2 | 3] ?? DIMENSIONS[0];
  return `${def.designation} ${def.name}`;
}
