import type { DiscoveryDef } from '../gameplay/DiscoveryManager';
import { DIMENSIONS, type DimensionDef } from '../world/DimensionConfigs';
import { escapeHtml, formatNumber } from './dom';

export interface JournalData {
  level: number;
  insight: number;
  nextLevelAt: number | null;
  discoveries: number;
  total: number;
  fragments: number;
  fragmentsTotal: number;
  defs: DiscoveryDef[];
  unresolved: Array<{ dimension: number; name: string; remaining: number; total: number }>;
  abilities: Array<{ code: string; name: string; description: string; cost: string; unlocked: boolean; selected: boolean }>;
  modes: Array<{ name: string; description: string; unlocked: boolean }>;
  achievements: Array<{ title: string; detail: string; unlocked: boolean }>;
  dimension: DimensionDef;
}

const TAG_LABEL: Record<string, string> = {
  origin: 'ORIGIN FRAGMENT',
  landmark: 'LANDMARK',
  anomaly: 'ANOMALY',
  gate: 'THRESHOLD BREACH',
};

/**
 * Full-screen journal overlay. It is re-rendered on open from the current
 * discovery state; the game is paused while it is open.
 */
export class DiscoveryJournal {
  readonly element: HTMLElement;
  private isOpen = false;

  constructor(
    parent: HTMLElement,
    private readonly onClose: () => void,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'journal-layer';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');
    this.element.setAttribute('aria-label', 'Discovery journal');
    parent.appendChild(this.element);
    this.element.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-journal-close]')) {
        this.onClose();
      }
    });
  }

  get opened(): boolean {
    return this.isOpen;
  }

  open(data: JournalData): void {
    this.element.innerHTML = this.template(data);
    this.element.classList.add('is-open');
    this.isOpen = true;
    const scroll = this.element.querySelector('.journal-scroll') as HTMLElement | null;
    if (scroll) scroll.scrollTop = 0;
  }

  close(): void {
    this.isOpen = false;
    this.element.classList.remove('is-open');
  }

  private entryHtml(def: DiscoveryDef): string {
    return `
      <article class="journal-entry journal-entry--${def.category}">
        <div class="entry-head">
          <span class="entry-tag">${escapeHtml(TAG_LABEL[def.category] ?? def.category.toUpperCase())}</span>
          <span class="entry-sub">${escapeHtml(def.subtitle)}</span>
        </div>
        <h3>${escapeHtml(def.title)}</h3>
        <p>${escapeHtml(def.lore)}</p>
      </article>`;
  }

  private template(data: JournalData): string {
    const byDim = new Map<number, DiscoveryDef[]>();
    for (const def of data.defs) {
      const list = byDim.get(def.dimension) ?? [];
      list.push(def);
      byDim.set(def.dimension, list);
    }
    const order: Array<'origin' | 'landmark' | 'gate' | 'anomaly'> = ['origin', 'landmark', 'gate', 'anomaly'];
    let entriesHtml = '';
    for (const dim of [0, 1, 2, 3]) {
      const def = DIMENSIONS[dim as 0 | 1 | 2 | 3];
      const list = (byDim.get(dim) ?? []).slice().sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category));
      const unresolved = data.unresolved.find((u) => u.dimension === dim);
      const remaining = unresolved ? unresolved.remaining : 0;
      entriesHtml += `
        <section class="journal-group">
          <header class="journal-group-head">
            <span class="group-code">${escapeHtml(def.designation)}</span>
            <h2>${escapeHtml(def.name)}</h2>
            <span class="group-meta">${list.length} recorded${remaining > 0 ? ` · ${remaining} unresolved` : ' · complete'}</span>
          </header>
          ${list.length > 0 ? list.map((d) => this.entryHtml(d)).join('') : `<p class="journal-empty">No signals recorded here yet. ${dim === 0 ? 'The Origin Core waits near your entry point.' : 'A gate in another dimension leads here.'}</p>`}
        </section>`;
    }

    const nextText = data.nextLevelAt !== null ? `${data.insight} / ${data.nextLevelAt} insight` : `${data.insight} insight · maximum`;
    const levelProgress = data.nextLevelAt !== null ? Math.min(100, ((data.insight % 5) / 5) * 100) : 100;
    const abilitiesHtml = data.abilities
      .map(
        (a) => `
          <li class="journal-ability ${a.unlocked ? 'is-unlocked' : 'is-locked'} ${a.selected ? 'is-selected' : ''}">
            <div class="ja-head"><span class="ja-code">${escapeHtml(a.code)}</span><span class="ja-name">${escapeHtml(a.name)}</span><span class="ja-state">${a.unlocked ? (a.selected ? 'ACTIVE' : 'READY') : 'LOCKED'}</span></div>
            <p>${a.unlocked ? escapeHtml(a.description) : 'Unlock through discovery.'}</p>
          </li>`,
      )
      .join('');
    const modesHtml = data.modes
      .map(
        (m) => `<li class="journal-mode ${m.unlocked ? 'is-unlocked' : 'is-locked'}"><b>${escapeHtml(m.name)}</b><span>${m.unlocked ? escapeHtml(m.description) : 'Locked. Listen to the Origin Core.'}</span></li>`,
      )
      .join('');
    const achievementsHtml = data.achievements
      .map(
        (a) => `<li class="journal-achievement ${a.unlocked ? 'is-unlocked' : ''}"><span class="ja-mark">${a.unlocked ? '✦' : '·'}</span><div><b>${escapeHtml(a.title)}</b><span>${escapeHtml(a.detail)}</span></div></li>`,
      )
      .join('');

    return `
      <div class="journal-panel">
        <header class="journal-head">
          <div>
            <span class="eyebrow">FIELD RECORD / ${escapeHtml(data.dimension.designation)} ${escapeHtml(data.dimension.name)}</span>
            <h1>DISCOVERY JOURNAL</h1>
          </div>
          <button type="button" class="btn btn-ghost" data-journal-close>CLOSE <span class="keycap-inline">ESC</span></button>
        </header>
        <div class="journal-scroll">
          <div class="journal-grid">
            <aside class="journal-side">
              <section class="journal-card journal-progress">
                <span class="hud-label">RESONANCE LEVEL</span>
                <div class="progress-level"><span class="level-number">${data.level}</span><span class="level-meta">${formatNumber(data.insight)} insight</span></div>
                <div class="progress-track"><span style="width:${levelProgress.toFixed(1)}%"></span></div>
                <div class="progress-foot">${nextText}</div>
                <div class="progress-stats">
                  <div><b>${data.discoveries}</b><span>of ${data.total} signals</span></div>
                  <div><b>${data.fragments}</b><span>of ${data.fragmentsTotal} origin fragments</span></div>
                </div>
              </section>
              <section class="journal-card">
                <h2 class="side-title">ABILITIES</h2>
                <ul class="journal-abilities">${abilitiesHtml}</ul>
                <h2 class="side-title side-title--spaced">GRAVITY MODES</h2>
                <ul class="journal-modes">${modesHtml}</ul>
              </section>
              <section class="journal-card">
                <h2 class="side-title">ACHIEVEMENTS</h2>
                <ul class="journal-achievements">${achievementsHtml}</ul>
              </section>
            </aside>
            <div class="journal-main">
              ${data.defs.length === 0 ? `<div class="journal-intro"><span class="eyebrow">NO RECORDS</span><p>Nothing is recorded yet. Attune the Origin Core at the Threshold, then walk the rings for anomalies and hidden echoes. The sensor at the top of your view reacts when something unresolved is near.</p></div>` : ''}
              ${entriesHtml}
            </div>
          </div>
        </div>
      </div>`;
  }
}
