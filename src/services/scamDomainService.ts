import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import { hostAndParents } from "@/core/security/links";

type Change = { type: "add" | "delete"; domains: string[] };

/**
 * Lista de dominios de estafa en memoria. Se baja entera al arrancar desde
 * Sinking Yachts (FishFish de respaldo, son los mismos datos) y cada
 * REFRESH_MINUTES se piden solo los cambios. Si la API falla, se sigue con la
 * última lista que había.
 */
export class ScamDomainService {
	private domains = new Set<string>();
	private lastSync = 0;
	private timer: ReturnType<typeof setInterval> | null = null;

	constructor(
		private readonly logger: Logger,
		private readonly fetchFn: typeof fetch = fetch,
		private readonly now: () => number = Date.now,
	) {}

	get size(): number {
		return this.domains.size;
	}

	/** True si el dominio o alguno de sus padres está en la lista. */
	has(host: string): boolean {
		return hostAndParents(host).some((candidate) => this.domains.has(candidate));
	}

	/** El dominio de la lista que coincide (el más específico), o null. */
	match(host: string): string | null {
		return hostAndParents(host).find((candidate) => this.domains.has(candidate)) ?? null;
	}

	private headers(): Record<string, string> {
		return { "X-Identity": CONFIG.SCAM_GUARD.IDENTITY };
	}

	private async fetchJson<T>(url: string): Promise<T | null> {
		try {
			const response = await this.fetchFn(url, {
				headers: this.headers(),
				signal: AbortSignal.timeout(15_000),
			});
			if (!response.ok) return null;
			return (await response.json()) as T;
		} catch (error) {
			this.logger.warn({ error, url }, "scam domain list request failed");
			return null;
		}
	}

	/** Baja la lista completa. Devuelve cuántos dominios cargó (0 si falló). */
	async load(): Promise<number> {
		const list =
			(await this.fetchJson<string[]>(CONFIG.SCAM_GUARD.LIST_URL)) ??
			(await this.fetchJson<string[]>(CONFIG.SCAM_GUARD.FALLBACK_URL));
		if (!Array.isArray(list) || list.length === 0) return 0;
		this.domains = new Set(list.map((domain) => domain.toLowerCase()));
		this.lastSync = this.now();
		this.logger.info({ domains: this.domains.size }, "scam domain list loaded");
		return this.domains.size;
	}

	/** Aplica los cambios desde la última sincronización. */
	async refresh(): Promise<void> {
		if (this.domains.size === 0) {
			await this.load();
			return;
		}
		const seconds = Math.ceil((this.now() - this.lastSync) / 1000) + 60;
		const changes = await this.fetchJson<Change[]>(`${CONFIG.SCAM_GUARD.RECENT_URL}/${seconds}`);
		if (!Array.isArray(changes)) return;
		for (const change of changes) {
			for (const domain of change.domains ?? []) {
				if (change.type === "add") this.domains.add(domain.toLowerCase());
				else if (change.type === "delete") this.domains.delete(domain.toLowerCase());
			}
		}
		this.lastSync = this.now();
	}

	start(): void {
		if (this.timer) return;
		void this.load();
		this.timer = setInterval(() => void this.refresh(), CONFIG.SCAM_GUARD.REFRESH_MINUTES * 60_000);
		this.timer.unref?.();
	}

	stop(): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}

	/** Para tests. */
	setDomains(domains: readonly string[]): void {
		this.domains = new Set(domains);
		this.lastSync = this.now();
	}
}
