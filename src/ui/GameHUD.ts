import type { KeyBindings } from '../core/GameState';
import type { GameEvents, InteractHint, ToastKind } from '../core/EventSystem';
import { escapeHtml, formatKey, formatPlayTime } from './dom';
import type { DimensionDef } from '../world/DimensionConfigs';
import type { AbilityInfo } from '../gameplay/AbilityManager';

type ToastPayload = GameEvents['toast'];

/**
 * Minimal in-game instrument HUD: dimension label, reserve readout, ability
 * panel, reticle, interaction hint, resonance sensor and toast stack.
 */
export class GameHUD {
  private readonly root: HTMLElement;
  private readonly toastRoot: HTMLElement;
  private readonly refs: Record<string, HTMLElement> = {};
  private toastTimers: number[] = [];
  private feedbackTimer = 0;
  private energyPulseTimer = 0;
  private lastEnergyText = '';
  private lastAbilityKey = '';

  constructor(root: HTMLElement, toastRoot: HTMLElement) {
    this.root = root;
    this.toastRoot = toastRoot;
    this.root.innerHTML = `
      <div class="hud-frame">
        <div class="hud-tl">
          <span class="hud-code" data-ref="dimCode">D-00</span>
          <div class="hud-dim-wrap">
            <span class="hud-dim" data-ref="dimName">THRESHOLD</span>
            <span class="hud-dim-sub" data-ref="dimSub">The still point</span>
          </div>
        </div>
        <div class="hud-tr">
          <span class="hud-seed" data-ref="seed">SEED —</span>
          <span class="hud-clock" data-ref="clock">00m 00s</span>
        </div>
        <div class="hud-sensor" data-ref="sensor">
          <span class="sensor-arrow" data-ref="sensorArrow">▲</span>
          <span class="sensor-text" data-ref="sensorText">UNRESOLVED SIGNAL</span>
        </div>
        <div class="hud-reticle" data-ref="reticle" aria-hidden="true">
          <span class="reticle-dot"></span>
          <span class="reticle-tick reticle-t"></span>
          <span class="reticle-tick reticle-b"></span>
          <span class="reticle-tick reticle-l"></span>
          <span class="reticle-tick reticle-r"></span>
        </div>
        <div class="hud-feedback" data-ref="feedback"></div>
        <div class="hud-hint" data-ref="hint">
          <span class="hud-hint-main" data-ref="hintMain"></span>
          <span class="hud-hint-sub" data-ref="hintSub"></span>
        </div>
        <div class="hud-portal" data-ref="portal">
          <span class="portal-label" data-ref="portalLabel">STABILIZING RIFT</span>
          <div class="portal-track"><span class="portal-fill" data-ref="portalFill"></span></div>
        </div>
        <div class="hud-bl hud-energy" data-ref="energyBox">
          <div class="hud-label">RESERVE <span class="hud-label-sub" data-ref="regen">+1.5 / s</span></div>
          <div class="energy-line">
            <span class="energy-value" data-ref="energyValue">65</span>
            <span class="energy-max" data-ref="energyMax">/ 100</span>
          </div>
          <div class="energy-bar"><span class="energy-fill" data-ref="energyFill"></span></div>
        </div>
        <div class="hud-bc hud-ability" data-ref="abilityBox">
          <div class="ability-head">
            <span class="ability-code" data-ref="abilityCode">G-01</span>
            <span class="ability-name" data-ref="abilityName">GRAVITY WELL</span>
            <span class="ability-cost" data-ref="abilityCost">5 energy / s</span>
          </div>
          <div class="ability-desc" data-ref="abilityDesc"></div>
          <div class="ability-params" data-ref="abilityParams"></div>
        </div>
        <div class="hud-br hud-keys" data-ref="keys"></div>
      </div>`;
    const names = [
      'dimCode', 'dimName', 'dimSub', 'seed', 'clock', 'sensor', 'sensorArrow', 'sensorText', 'reticle',
      'feedback', 'hint', 'hintMain', 'hintSub', 'portal', 'portalLabel', 'portalFill', 'energyBox',
      'energyValue', 'energyMax', 'energyFill', 'regen', 'abilityBox', 'abilityCode', 'abilityName',
      'abilityCost', 'abilityDesc', 'abilityParams', 'keys',
    ];
    for (const name of names) {
      const node = this.root.querySelector(`[data-ref="${name}"]`) as HTMLElement | null;
      if (node) this.refs[name] = node;
    }
  }

  show(): void {
    this.root.classList.remove('is-hidden');
  }

  hide(): void {
    this.root.classList.add('is-hidden');
    this.setHint({ text: '', visible: false });
    this.setPortal(0, '', false);
  }

  setDimension(def: DimensionDef): void {
    this.refs.dimCode.textContent = def.designation;
    this.refs.dimName.textContent = def.name;
    this.refs.dimSub.textContent = def.subtitle;
    this.refs.regen.textContent = `+${def.energyRegen.toFixed(1)} / s`;
    this.root.style.setProperty('--dim-accent', def.accentCss);
    this.root.style.setProperty('--dim-secondary', def.secondaryCss);
  }

  setSeed(seed: string): void {
    this.refs.seed.textContent = `SEED ${seed}`;
  }

  setClock(seconds: number): void {
    this.refs.clock.textContent = formatPlayTime(seconds);
  }

  setEnergy(energy: number, max: number, delta = 0): void {
    const rounded = Math.round(energy);
    const text = String(rounded);
    if (text !== this.lastEnergyText) {
      this.lastEnergyText = text;
      this.refs.energyValue.textContent = text;
    }
    this.refs.energyMax.textContent = `/ ${Math.round(max)}`;
    const pct = Math.max(0, Math.min(100, (energy / Math.max(1, max)) * 100));
    this.refs.energyFill.style.width = `${pct.toFixed(1)}%`;
    this.refs.energyBox.classList.toggle('is-low', energy <= 20);
    if (Math.abs(delta) >= 0.95) {
      const box = this.refs.energyBox;
      box.classList.remove('is-gain', 'is-loss');
      // force style recalculation only when a visible pulse is needed
      void box.offsetWidth;
      box.classList.add(delta > 0 ? 'is-gain' : 'is-loss');
      window.clearTimeout(this.energyPulseTimer);
      this.energyPulseTimer = window.setTimeout(() => box.classList.remove('is-gain', 'is-loss'), 320);
    }
  }

  setAbility(info: AbilityInfo, index: number, total: number, gravity: { mode: string; strength: number; radius: number; active: boolean }): void {
    this.refs.abilityCode.textContent = `${info.code}  ${index + 1}/${total}`;
    this.refs.abilityName.textContent = info.name;
    this.refs.abilityCost.textContent = info.cost;
    this.refs.abilityDesc.textContent = info.description;
    const key = `${gravity.mode}|${gravity.strength}|${gravity.radius}|${gravity.active}`;
    if (key !== this.lastAbilityKey) {
      this.lastAbilityKey = key;
      this.refs.abilityParams.innerHTML =
        `<span class="param ${gravity.active ? 'is-active' : ''}">MODE <b>${escapeHtml(gravity.mode.toUpperCase())}</b></span>` +
        `<span class="param">FORCE <b>${gravity.strength}</b></span>` +
        `<span class="param">RADIUS <b>${gravity.radius} m</b></span>`;
    }
  }

  setGravityModeHighlight(active: boolean): void {
    const modeEl = this.refs.abilityParams.querySelector('.param');
    if (modeEl) modeEl.classList.toggle('is-active', active);
  }

  setBindingLabels(bindings: KeyBindings): void {
    this.refs.keys.innerHTML =
      `<span><b>${escapeHtml(formatKey(bindings.journal))}</b> JOURNAL</span>` +
      `<span><b>ESC</b> PAUSE</span>` +
      `<span class="hud-keys-long"><b>${escapeHtml(formatKey(bindings.cycleAbility))}</b> ABILITY · ` +
      `<b>${escapeHtml(formatKey(bindings.cycleMode))}</b> MODE · ` +
      `<b>${escapeHtml(formatKey(bindings.forceDown))}/${escapeHtml(formatKey(bindings.forceUp))}</b> FORCE · ` +
      `<b>${escapeHtml(formatKey(bindings.radiusDown))}/${escapeHtml(formatKey(bindings.radiusUp))}</b> RADIUS</span>`;
  }

  setSensor(active: boolean, distance: number, angle: number, label: string): void {
    const el = this.refs.sensor;
    if (!active) {
      if (el.classList.contains('is-visible')) el.classList.remove('is-visible');
      return;
    }
    el.classList.add('is-visible');
    this.refs.sensorArrow.style.transform = `rotate(${angle}rad)`;
    this.refs.sensorText.textContent = `${label} · ${Math.round(distance)} m`;
  }

  setHint(hint: InteractHint): void {
    const el = this.refs.hint;
    if (!hint.visible) {
      el.classList.remove('is-visible');
      return;
    }
    this.refs.hintMain.textContent = hint.text;
    this.refs.hintSub.textContent = hint.sub ?? '';
    el.classList.add('is-visible');
  }

  setPortal(progress: number, label: string, active: boolean): void {
    const el = this.refs.portal;
    if (!active) {
      el.classList.remove('is-visible');
      return;
    }
    el.classList.add('is-visible');
    this.refs.portalLabel.textContent = label || 'STABILIZING RIFT';
    this.refs.portalFill.style.width = `${Math.max(0, Math.min(1, progress)) * 100}%`;
  }

  /** Short ability feedback line under the reticle. */
  feedback(text: string, ok: boolean): void {
    const el = this.refs.feedback;
    el.textContent = text;
    el.classList.remove('is-ok', 'is-warn');
    el.classList.add('is-visible', ok ? 'is-ok' : 'is-warn');
    window.clearTimeout(this.feedbackTimer);
    this.feedbackTimer = window.setTimeout(() => el.classList.remove('is-visible'), 1300);
    this.pulseReticle(ok);
  }

  pulseReticle(ok: boolean): void {
    const r = this.refs.reticle;
    r.classList.remove('is-ok', 'is-warn');
    void r.offsetWidth;
    r.classList.add(ok ? 'is-ok' : 'is-warn');
    window.setTimeout(() => r.classList.remove('is-ok', 'is-warn'), 320);
  }

  private toastIcon(kind: ToastKind): string {
    switch (kind) {
      case 'discovery':
        return '◈';
      case 'unlock':
        return '✦';
      case 'warn':
        return '!';
      case 'system':
        return '◇';
      default:
        return '·';
    }
  }

  notify(payload: ToastPayload): void {
    const node = document.createElement('div');
    node.className = `toast toast--${payload.kind}`;
    node.innerHTML =
      `<span class="toast-mark" aria-hidden="true">${this.toastIcon(payload.kind)}</span>` +
      `<div class="toast-body"><span class="toast-title">${escapeHtml(payload.title)}</span>` +
      (payload.detail ? `<span class="toast-detail">${escapeHtml(payload.detail)}</span>` : '') +
      `</div>`;
    this.toastRoot.appendChild(node);
    while (this.toastRoot.children.length > 4) {
      this.toastRoot.firstElementChild?.remove();
    }
    const duration = payload.duration ?? (payload.kind === 'discovery' ? 6200 : 3800);
    const timer = window.setTimeout(() => {
      node.classList.add('is-leaving');
      const removeTimer = window.setTimeout(() => node.remove(), 360);
      this.toastTimers.push(removeTimer);
    }, duration);
    this.toastTimers.push(timer);
  }

  clearToasts(): void {
    for (const t of this.toastTimers) {
      window.clearTimeout(t);
    }
    this.toastTimers = [];
    this.toastRoot.innerHTML = '';
    this.refs.feedback.classList.remove('is-visible');
    this.refs.hint.classList.remove('is-visible');
    this.refs.portal.classList.remove('is-visible');
    this.refs.sensor.classList.remove('is-visible');
  }
}
