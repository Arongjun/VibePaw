// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Arong (VibePaw) — https://github.com/Arongjun/VibePaw

/**
 * 自适应高刷帧率控制器（支持 60 / 120 / 240 fps 档位与深睡 15 fps 自动降频）。
 * 通过滑动 16 帧中位数采样识别显示器真实刷新周期，在高刷屏上稳定限帧，
 * 并在进入深睡/低功耗时自动降至 15 fps，兼顾丝滑手感与续航。
 */

export const VALID_FPS_CAPS = Object.freeze([60, 120, 240]);
export const DEFAULT_FPS_CAP = 60;
export const SLEEP_FPS = 15;
export const LOW_TIER_FPS = 40;
export const LOW_TIER_IDLE_FPS = 20;
export const LOW_TIER_SLEEP_FPS = 10;

export function normalizeFpsCap(value) {
  const n = Number(value);
  return VALID_FPS_CAPS.includes(n) ? n : DEFAULT_FPS_CAP;
}

export class FramePacer {
  constructor(capOrOpts = DEFAULT_FPS_CAP) {
    const rawCap = typeof capOrOpts === "object" && capOrOpts !== null ? capOrOpts.cap : capOrOpts;
    this.samples = new Float64Array(16);
    this.capFps = normalizeFpsCap(rawCap);
    this.enabled = true;
    this.reset();
  }

  get detectedHz() {
    return this.measuredPeriodSec > 0 ? Math.round(1 / this.measuredPeriodSec) : 0;
  }

  observeMs(nowMs) {
    if (Number.isFinite(nowMs)) this.observe(nowMs / 1000);
  }

  intervalMs({ hidden = false, lowTier = false, active = true, sleeping = false } = {}) {
    if (hidden) return 250;
    if (lowTier) {
      if (active) return 1000 / LOW_TIER_FPS;
      return sleeping ? 1000 / LOW_TIER_SLEEP_FPS : 1000 / LOW_TIER_IDLE_FPS;
    }
    if (active) return 1000 / this.capFps;
    return sleeping ? 1000 / SLEEP_FPS : 1000 / 30;
  }

  setCap(fps) {
    const next = normalizeFpsCap(fps);
    if (next === this.capFps) return false;
    this.capFps = next;
    this.reset();
    return true;
  }

  getCap() {
    return this.capFps;
  }

  reset() {
    this.lastRafSec = null;
    this.sampleCount = 0;
    this.measuredPeriodSec = 0;
    this.fastWindows = 0;
    this.highRefresh = false;
    this.mode = "direct";
    this.nextAtSec = null;
    this.lastRunSec = -Infinity;
  }

  observe(nowSec) {
    if (!Number.isFinite(nowSec)) return;
    const dt = this.lastRafSec === null ? 0 : nowSec - this.lastRafSec;
    if (dt <= 0 || dt > 0.12) {
      this.reset();
    } else {
      this.samples[this.sampleCount++] = dt;
      if (this.sampleCount === this.samples.length) {
        const sorted = Float64Array.from(this.samples).sort();
        this.measuredPeriodSec = (sorted[7] + sorted[8]) * 0.5;
        this.sampleCount = 0;
        const enterHz = this.capFps === 60 ? 84 : this.capFps * 1.1;
        const exitHz = this.capFps === 60 ? 80 : this.capFps * 1.05;
        this.fastWindows = this.measuredPeriodSec < 1 / enterHz ? this.fastWindows + 1 : 0;
        if (this.fastWindows >= 2) this.highRefresh = true;
        else if (this.measuredPeriodSec >= 1 / exitHz) this.highRefresh = false;
      }
    }
    this.lastRafSec = nowSec;
  }

  /**
   * 判定当前 rAF 是否执行渲染。
   * @param {number} nowMs 当前单调时间戳（ms）
   * @param {{ active?: boolean, sleeping?: boolean, lowTier?: boolean, force?: boolean }} opts
   */
  shouldRender(nowMs, opts = {}) {
    const nowSec = Number.isFinite(nowMs) ? nowMs / 1000 : 0;
    this.observe(nowSec);
    if (opts.force) {
      this.nextAtSec = null;
      this.lastRunSec = nowSec;
      return true;
    }

    const sleeping = !!opts.sleeping;
    const lowTier = !!opts.lowTier;
    const active = opts.active !== false;

    let targetFps = null;
    let nextMode = "direct";
    if (sleeping) {
      targetFps = lowTier ? LOW_TIER_SLEEP_FPS : SLEEP_FPS;
      nextMode = "sleep";
    } else if (lowTier) {
      targetFps = active ? LOW_TIER_FPS : LOW_TIER_IDLE_FPS;
      nextMode = active ? "low-active" : "low-idle";
    } else if (!active) {
      targetFps = Math.min(30, this.capFps);
      nextMode = "idle";
    } else if (this.enabled && (this.highRefresh || this.capFps < 240)) {
      // On 60Hz monitors with cap=60, let native rAF run directly without jitter.
      if (this.highRefresh || (this.measuredPeriodSec > 0 && this.measuredPeriodSec < 1 / (this.capFps * 1.08))) {
        targetFps = this.capFps;
        nextMode = "cap";
      } else {
        nextMode = "direct";
      }
    }

    if (nextMode !== this.mode) {
      this.mode = nextMode;
      this.nextAtSec = null;
    }

    if (targetFps !== null) {
      const period = 1 / targetFps;
      const jitter = Math.min(0.0025, period * 0.22);
      if (this.nextAtSec !== null && nowSec < this.nextAtSec - jitter) {
        return false;
      }
      const driftCap = Math.min(period * 0.75, (this.measuredPeriodSec || period) + jitter);
      this.nextAtSec =
        this.nextAtSec === null || nowSec - this.nextAtSec > driftCap
          ? nowSec + period
          : this.nextAtSec + period;
    }

    this.lastRunSec = nowSec;
    return true;
  }

  stats() {
    return {
      capFps: this.capFps,
      mode: this.mode,
      highRefresh: this.highRefresh,
      measuredHz: this.measuredPeriodSec > 0 ? Math.round(1 / this.measuredPeriodSec) : 0,
    };
  }
}
