/**
 * Hybrid logical clock.
 *
 * A timestamp that orders changes sensibly even when phone clocks disagree. It is a string that sorts
 * correctly with plain `<` / `>`:   <9 chars: milliseconds, base36><3 chars: counter, base36><8 chars: device id>
 * The device id suffix makes every timestamp unique, so two changes never tie.
 */
export type Hlc = string;

const MS_LEN = 9;
const COUNTER_LEN = 3;
const COUNTER_MAX = 36 ** COUNTER_LEN - 1;
/** A remote clock further ahead than this is not allowed to drag ours forward. */
export const MAX_DRIFT_MS = 24 * 60 * 60 * 1000;

export interface HlcParts {
  ms: number;
  counter: number;
  device: string;
}

export function packHlc(ms: number, counter: number, device: string): Hlc {
  return ms.toString(36).padStart(MS_LEN, '0') + counter.toString(36).padStart(COUNTER_LEN, '0') + device;
}

export function unpackHlc(hlc: Hlc): HlcParts {
  return {
    ms: parseInt(hlc.slice(0, MS_LEN), 36),
    counter: parseInt(hlc.slice(MS_LEN, MS_LEN + COUNTER_LEN), 36),
    device: hlc.slice(MS_LEN + COUNTER_LEN),
  };
}

export function isHlc(value: unknown): value is Hlc {
  return typeof value === 'string' && /^[0-9a-z]{12}[0-9a-hjkmnp-tv-z]{8}$/.test(value);
}

export interface ClockState {
  ms: number;
  counter: number;
}

export class Clock {
  readonly device: string;
  private ms: number;
  private counter: number;
  private readonly now: () => number;

  constructor(device: string, state: ClockState = { ms: 0, counter: 0 }, now: () => number = Date.now) {
    this.device = device;
    this.ms = state.ms;
    this.counter = state.counter;
    this.now = now;
  }

  /** Timestamp for a new local change. Always greater than every timestamp this clock has issued or seen. */
  tick(): Hlc {
    const wall = this.now();
    if (wall > this.ms) {
      this.ms = wall;
      this.counter = 0;
    } else if (this.counter < COUNTER_MAX) {
      this.counter += 1;
    } else {
      this.ms += 1;
      this.counter = 0;
    }
    return packHlc(this.ms, this.counter, this.device);
  }

  /** Call for every timestamp received from another device, so our next change sorts after it. */
  observe(remote: Hlc): void {
    const r = unpackHlc(remote);
    if (r.ms - this.now() > MAX_DRIFT_MS) return; // a phone with a broken clock; keep its change, ignore its time
    if (r.ms > this.ms || (r.ms === this.ms && r.counter > this.counter)) {
      this.ms = r.ms;
      this.counter = r.counter;
    }
  }

  state(): ClockState {
    return { ms: this.ms, counter: this.counter };
  }
}
