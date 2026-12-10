import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import {
	extractLinks,
	isShortener,
	lookalikeBrand,
	normalizeHost,
	scamPhrases,
} from "@/core/security/links";
import {
	appealResultDMCard,
	appealReviewCard,
	scamDMCard,
	scamSuspectCard,
	scamUnmutedCard,
	scamWarningDMCard,
} from "@/discord/cards";
import type { CooldownRepository } from "@/repositories/cooldownRepository";
import type { ModerationRepository } from "@/repositories/moderationRepository";
import type { ModerationService } from "@/services/moderationService";
import type { ScamDomainService } from "@/services/scamDomainService";

export type ScamVerdict =
	| { kind: "clean" }
	/** El dominio está en la lista. `via` es el acortador si llegó por redirección. */
	| { kind: "scam"; domain: string; via?: string }
	| { kind: "suspect"; reasons: string[] };

export type AppealResult = "sent" | "duplicate" | "not-found";

/** `caseId` es null si no se pudo silenciar (el autor tiene más permisos que el bot). */
export interface PunishResult {
	muted: boolean;
	caseId: number | null;
}

const MAX_SHORT_LINKS = 3;
/** Cuántos mensajes recuerda para no avisar dos veces del mismo. */
const MAX_REMEMBERED_ALERTS = 5_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Anti-estafas: compara los enlaces de un mensaje con la lista de dominios
 * de estafa (también detrás de acortadores) y busca señales de estafa
 * (dominios que imitan marcas, frases típicas, @everyone con enlace).
 * Confirmado: silencio de MUTE_DAYS con caso y MD con botón para apelar.
 * Sospechoso: aviso al staff para que decida. No guarda mensajes.
 */
export class ScamGuardService {
	/**
	 * Mensajes sospechosos ya avisados. Discord edita el mensaje para agregar
	 * la vista previa del enlace, y sin esto el aviso llegaría dos veces.
	 */
	private readonly alerted = new Set<string>();

	constructor(
		private readonly domains: ScamDomainService,
		private readonly moderation: ModerationService,
		private readonly moderationRepo: ModerationRepository,
		private readonly cooldowns: CooldownRepository,
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
		private readonly isSafeUrl: (url: string) => boolean,
		private readonly fetchFn: typeof fetch = fetch,
	) {}

	async analyze(input: { content: string; mentionsEveryone: boolean }): Promise<ScamVerdict> {
		const { urls, hosts } = extractLinks(input.content);
		if (hosts.length === 0) return { kind: "clean" };

		for (const host of hosts) {
			const domain = this.domains.match(host);
			if (domain) return { kind: "scam", domain };
		}

		const linkHosts = new Set<string>();
		for (const url of urls) {
			try {
				linkHosts.add(normalizeHost(new URL(url).hostname));
			} catch {
				// URL inválida
			}
		}

		const shortened = urls.filter((url) => {
			try {
				return isShortener(new URL(url).hostname);
			} catch {
				return false;
			}
		});
		for (const url of shortened.slice(0, MAX_SHORT_LINKS)) {
			const via = normalizeHost(new URL(url).hostname);
			for (const host of await this.followRedirects(url)) {
				const domain = this.domains.match(host);
				if (domain) return { kind: "scam", domain, via };
				linkHosts.add(host);
			}
		}

		const reasons: string[] = [];
		for (const host of linkHosts) {
			const brand = lookalikeBrand(host);
			if (brand) reasons.push(`\`${host}\` parece imitar a ${brand}`);
		}
		if (urls.length > 0) {
			reasons.push(...scamPhrases(input.content).map((reason) => `El mensaje ${reason}`));
			if (input.mentionsEveryone) reasons.push("Menciona a @everyone con un enlace");
		}
		return reasons.length > 0 ? { kind: "suspect", reasons } : { kind: "clean" };
	}

	/**
	 * Sigue las redirecciones de un acortador sin abrir la página final.
	 * Devuelve los dominios por los que pasó. Nunca toca redes internas.
	 */
	async followRedirects(url: string): Promise<string[]> {
		const visited: string[] = [];
		let current = url;
		for (let hop = 0; hop < CONFIG.SCAM_GUARD.MAX_REDIRECTS; hop++) {
			if (!this.isSafeUrl(current)) break;
			let location: string | null = null;
			try {
				const response = await this.fetchFn(current, {
					method: "HEAD",
					redirect: "manual",
					signal: AbortSignal.timeout(CONFIG.SCAM_GUARD.REDIRECT_TIMEOUT_MS),
				});
				location = response.headers.get("location");
			} catch (error) {
				this.logger.debug({ error }, "could not follow short link");
				break;
			}
			if (!location) break;
			try {
				current = new URL(location, current).toString();
				visited.push(normalizeHost(new URL(current).hostname));
			} catch {
				break;
			}
		}
		return visited;
	}

	/**
	 * Silencia MUTE_DAYS al autor, registra el caso y le manda un MD con el
	 * botón para apelar. Si el bot no puede silenciarlo (dueño, administradores
	 * o un rol más alto), no hay caso: le avisa por MD y lo reporta en
	 * moderación.
	 */
	async punish(data: {
		guildId: string;
		channelId: string;
		userId: string;
		userTag: string;
		userAvatar?: string;
		reason: string;
		detail: string;
		moderatorId: string;
		moderatorTag: string;
	}): Promise<PunishResult> {
		const durationMs = CONFIG.SCAM_GUARD.MUTE_DAYS * DAY_MS;
		const guildName = await this.discord.fetchGuildName(data.guildId).catch(() => "el servidor");
		try {
			await this.discord.timeoutMember(data.guildId, data.userId, durationMs, data.reason);
		} catch (error) {
			this.logger.info({ error, userId: data.userId }, "scam sender cannot be muted");
			await this.discord
				.sendMessage(CONFIG.CHANNELS.MOD_LOG, {
					...scamUnmutedCard({
						userId: data.userId,
						userTag: data.userTag,
						channelId: data.channelId,
						detail: data.detail,
					}),
				})
				.catch((sendError) =>
					this.logger.error({ error: sendError }, "failed to report unmuted scam"),
				);
			await this.discord
				.sendDM(data.userId, { ...scamWarningDMCard({ guildName, detail: data.detail }) })
				.catch(() => {});
			return { muted: false, caseId: null };
		}

		const row = await this.moderationRepo.create({
			type: "mute",
			targetUserId: data.userId,
			moderatorId: data.moderatorId,
			guildId: data.guildId,
			reason: data.reason,
			duration: durationMs,
			extra: data.detail,
		});
		await this.moderation.sendAuditLog({
			caseId: row.id,
			type: "mute",
			targetUserId: data.userId,
			targetTag: data.userTag,
			moderatorId: data.moderatorId,
			moderatorTag: data.moderatorTag,
			reason: data.reason,
			duration: durationMs,
			extra: data.detail,
			targetAvatar: data.userAvatar,
		});

		await this.discord
			.sendDM(data.userId, {
				...scamDMCard({
					guildId: data.guildId,
					guildName,
					caseId: row.id,
					days: CONFIG.SCAM_GUARD.MUTE_DAYS,
					detail: data.detail,
				}),
			})
			.catch(() => this.logger.info({ userId: data.userId }, "scam sender has DMs closed"));
		return { muted: true, caseId: row.id };
	}

	/** Aviso al staff con el mensaje y botones para borrar y silenciar o ignorar. */
	async alertSuspect(data: {
		guildId: string;
		channelId: string;
		messageId: string;
		userId: string;
		userTag: string;
		content: string;
		reasons: string[];
	}): Promise<void> {
		if (this.alerted.has(data.messageId)) return;
		this.alerted.add(data.messageId);
		if (this.alerted.size > MAX_REMEMBERED_ALERTS) {
			const oldest = this.alerted.values().next().value;
			if (oldest) this.alerted.delete(oldest);
		}
		await this.discord
			.sendMessage(CONFIG.CHANNELS.REPORTS, { ...scamSuspectCard(data) })
			.catch((error) => this.logger.error({ error }, "failed to alert suspicious message"));
	}

	/** Manda la apelación al staff. Una sola apelación por caso. */
	async submitAppeal(data: {
		guildId: string;
		caseId: number;
		userId: string;
		userTag: string;
		appeal: string;
	}): Promise<AppealResult> {
		const row = await this.moderationRepo.findById(data.caseId);
		if (!row || row.targetUserId !== data.userId || row.guildId !== data.guildId)
			return "not-found";

		const key = `scam-appeal:${data.caseId}`;
		if (await this.cooldowns.find(data.userId, key)) return "duplicate";
		await this.cooldowns.set(
			data.userId,
			key,
			new Date(Date.now() + CONFIG.SCAM_GUARD.APPEAL_DAYS * DAY_MS),
		);

		await this.discord.sendMessage(CONFIG.CHANNELS.REPORTS, {
			...appealReviewCard({
				guildId: data.guildId,
				caseId: data.caseId,
				userId: data.userId,
				userTag: data.userTag,
				appeal: data.appeal,
				caseReason: row.reason,
				detail: row.extra,
				createdAt: row.createdAt,
			}),
		});
		return "sent";
	}

	/** Decisión del moderador: quita o mantiene el silencio y avisa al usuario. */
	async resolveAppeal(data: {
		guildId: string;
		caseId: number;
		userId: string;
		accepted: boolean;
		/** Respuesta opcional del moderador para el usuario. */
		response?: string;
	}): Promise<void> {
		if (data.accepted) {
			await this.discord
				.timeoutMember(data.guildId, data.userId, null, `Apelación aceptada (caso #${data.caseId})`)
				.catch((error) => this.logger.warn({ error }, "failed to remove scam timeout"));
		}
		const guildName = await this.discord.fetchGuildName(data.guildId).catch(() => "el servidor");
		await this.discord
			.sendDM(data.userId, {
				...appealResultDMCard({
					accepted: data.accepted,
					caseId: data.caseId,
					guildName,
					response: data.response,
				}),
			})
			.catch(() => {});
	}
}
