export type TimerHandle = ReturnType<typeof setTimeout>;

export interface Clock {
	now(): Date;
	setTimeout(callback: () => void, delayMs: number): TimerHandle;
	clearTimeout(handle: TimerHandle): void;
	setInterval(callback: () => void, delayMs: number): TimerHandle;
	clearInterval(handle: TimerHandle): void;
}

export const systemClock: Clock = {
	now: () => new Date(),
	setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
	clearTimeout: (handle) => clearTimeout(handle),
	setInterval: (callback, delayMs) => setInterval(callback, delayMs),
	clearInterval: (handle) => clearInterval(handle),
};

/** Deterministic clock for tests: timers only fire when `advance()` is called. */
export class FakeClock implements Clock {
	private current = 0;
	private nextId = 1;
	private readonly timers = new Map<number, { at: number; callback: () => void; every?: number }>();

	constructor(start: Date = new Date("2026-01-01T00:00:00.000Z")) {
		this.current = start.getTime();
	}

	now(): Date {
		return new Date(this.current);
	}

	setTimeout(callback: () => void, delayMs: number): TimerHandle {
		const id = this.nextId++;
		this.timers.set(id, { at: this.current + Math.max(0, delayMs), callback });
		return id as unknown as TimerHandle;
	}

	clearTimeout(handle: TimerHandle): void {
		this.timers.delete(handle as unknown as number);
	}

	setInterval(callback: () => void, delayMs: number): TimerHandle {
		const id = this.nextId++;
		this.timers.set(id, {
			at: this.current + Math.max(0, delayMs),
			callback,
			every: Math.max(1, delayMs),
		});
		return id as unknown as TimerHandle;
	}

	clearInterval(handle: TimerHandle): void {
		this.timers.delete(handle as unknown as number);
	}

	advance(ms: number): void {
		const target = this.current + ms;
		for (;;) {
			const due = [...this.timers.entries()]
				.filter(([, timer]) => timer.at <= target)
				.sort((a, b) => a[1].at - b[1].at)
				.at(0);
			if (!due) break;
			const [id, timer] = due;
			this.current = timer.at;
			if (timer.every) timer.at += timer.every;
			else this.timers.delete(id);
			timer.callback();
		}
		this.current = target;
	}
}
