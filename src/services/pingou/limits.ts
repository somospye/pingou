import { CONFIG } from "@/config";

const MINUTE_MS = 60_000;
const WARN_EVERY_MS = 60 * MINUTE_MS;

/** Deja pasar `max` usos por clave dentro de una ventana que se va corriendo. */
class UsageWindow {
	private readonly uses = new Map<string, number[]>();
	private readonly warnedAt = new Map<string, number>();

	constructor(
		private readonly max: number,
		private readonly windowMs: number,
	) {}

	/** Cuándo se libera un uso. Si ya pasó, hay lugar. */
	freeAt(key: string): number {
		const oldest = this.uses.get(key)?.at(-this.max);
		return oldest === undefined ? 0 : oldest + this.windowMs;
	}

	add(key: string, now: number) {
		// Con los últimos `max` alcanza para saber si está llena
		const times = [...(this.uses.get(key) ?? []), now].slice(-this.max);
		this.uses.set(key, times);
	}

	/** true la primera vez en una hora, para no avisar en cada mensaje. */
	shouldWarn(key: string, now: number): boolean {
		if (now - (this.warnedAt.get(key) ?? 0) < WARN_EVERY_MS) return false;
		this.warnedAt.set(key, now);
		return true;
	}

	prune(now: number) {
		for (const [key, times] of this.uses) {
			if (now - (times.at(-1) ?? 0) >= this.windowMs) this.uses.delete(key);
		}
		for (const [key, at] of this.warnedAt) {
			if (now - at >= WARN_EVERY_MS) this.warnedAt.delete(key);
		}
	}
}

export interface Blocked {
	/** "user" si se llenó lo de esa persona; "shared" si fue el canal o el total. */
	scope: "user" | "shared";
	/** Desde cuándo puede volver a hablarle. */
	until: number;
	/** Si toca explicarlo con un mensaje. */
	warn: boolean;
}

function windowsFor(limits: Array<{ MAX: number; MINUTES: number }>) {
	return limits.map((l) => new UsageWindow(l.MAX, l.MINUTES * MINUTE_MS));
}

/**
 * Cuántos mensajes contesta la IA (CONFIG.AI.RATE_LIMITS). Se cuenta en
 * memoria: al reiniciar el bot empieza de cero.
 */
class ChatLimits {
	private readonly user = windowsFor(CONFIG.AI.RATE_LIMITS.USER);
	private readonly channel = windowsFor(CONFIG.AI.RATE_LIMITS.CHANNEL);
	private readonly total = windowsFor(CONFIG.AI.RATE_LIMITS.TOTAL);

	/** Cuenta el mensaje si cabe en todos los límites. Si no, dice por qué. */
	take(userId: string, channelId: string, now = Date.now()): Blocked | null {
		const check =
			(scope: Blocked["scope"], key: string) => (window: UsageWindow) => ({
				scope,
				key,
				window,
				until: window.freeAt(key),
			});
		const checks = [
			...this.user.map(check("user", userId)),
			...this.channel.map(check("shared", channelId)),
			...this.total.map(check("shared", "total")),
		];
		const longest = checks.reduce((a, b) => (b.until > a.until ? b : a));
		if (longest.until <= now) {
			for (const { window, key } of checks) window.add(key, now);
			return null;
		}
		const { scope, key, window, until } = longest;
		return { scope, until, warn: window.shouldWarn(key, now) };
	}

	prune(now = Date.now()) {
		for (const window of [...this.user, ...this.channel, ...this.total]) {
			window.prune(now);
		}
	}
}

export const chatLimits = new ChatLimits();

const { POLLS } = CONFIG.AI.RATE_LIMITS;
export const pollLimit = new UsageWindow(POLLS.MAX, POLLS.MINUTES * MINUTE_MS);
