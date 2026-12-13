import type { TimerHandle } from "@/core/clock";
import type { PingouContext } from "./settings";
import type { ChatPort } from "./types";

/** Discord muestra "escribiendo..." unos 10 s, o hasta que el bot manda algo. */
const RENEW_MS = 8_000;

/** Pausa de "escribiendo" antes de un mensaje, según su largo (como alguien que tipea rápido). */
export function typingDelay(text: string): number {
	return Math.min(700 + text.length * 30, 6_000);
}

/**
 * "Escribiendo..." al ritmo de la respuesta: aparece cuando va a decir algo
 * (mientras lo piensa y antes de cada mensaje), se renueva mientras siga, y
 * deja de renovarse en cuanto ya no va a escribir más. Discord lo apaga solo
 * al llegar cada mensaje, así que después de uno se vuelve a encender solo si
 * viene otro.
 */
export class TypingIndicator {
	private active = false;
	private since: number | null = null;
	private timer: TimerHandle | null = null;

	constructor(
		private readonly ctx: Pick<PingouContext, "clock">,
		private readonly port: ChatPort,
		private readonly channelId: string,
	) {}

	/**
	 * Muestra "escribiendo..." (ya mismo) y lo mantiene. Devuelve cuánto hace
	 * que se está mostrando, para no esperar de más antes de mandar.
	 */
	start(): number {
		const now = this.ctx.clock.now().getTime();
		this.active = true;
		this.since ??= now;
		this.pulse();
		this.timer ??= this.ctx.clock.setInterval(() => {
			if (this.active) this.pulse();
		}, RENEW_MS);
		return now - this.since;
	}

	/** Llegó un mensaje suyo: Discord apagó el indicador. */
	sent(): void {
		this.active = false;
		this.since = null;
	}

	/** Por ahora no va a escribir: deja de renovarlo. */
	pause(): void {
		this.active = false;
		this.since = null;
	}

	stop(): void {
		this.pause();
		if (this.timer) this.ctx.clock.clearInterval(this.timer);
		this.timer = null;
	}

	private pulse(): void {
		void this.port.typing(this.channelId).catch(() => {});
	}
}
