import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { DiscordApi } from "@/core/ports";
import { starboardCard } from "@/discord/cards";
import type { CommunityRepository } from "@/repositories/communityRepository";

/** Canales cuyos mensajes nunca van al starboard. */
function ignoredChannels(): string[] {
	return [
		CONFIG.CHANNELS.STARBOARD,
		CONFIG.CHANNELS.MOD_LOG,
		CONFIG.CHANNELS.REPORTS,
		CONFIG.CHANNELS.JOBS_VERIFICATION,
		CONFIG.CHANNELS.REP_NOTIFICATION,
	].filter(Boolean);
}

/**
 * Starboard: cuando un mensaje junta THRESHOLD ⭐ se publica en el canal de
 * destacados y el conteo se actualiza con cada reacción. No cuentan las
 * estrellas del autor ni las de bots, los mensajes de bots no entran y se
 * ignoran los canales NSFW y los del staff. Si el original se edita o se
 * borra, la entrada también. Las actualizaciones de un mismo mensaje van en
 * fila para no publicarlo dos veces.
 */
export class StarboardService {
	private readonly queues = new Map<string, Promise<void>>();

	constructor(
		private readonly repo: CommunityRepository,
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
	) {}

	/** Vuelve a calcular las estrellas de un mensaje y actualiza su entrada. */
	sync(channelId: string, messageId: string, guildId: string): Promise<void> {
		const previous = this.queues.get(messageId) ?? Promise.resolve();
		const next = previous
			.then(() => this.update(channelId, messageId, guildId))
			.catch((error) => this.logger.error({ error }, "starboard update failed"))
			.finally(() => {
				if (this.queues.get(messageId) === next) this.queues.delete(messageId);
			});
		this.queues.set(messageId, next);
		return next;
	}

	/** Al editarse un mensaje ya destacado, actualiza su entrada. */
	async refreshIfPosted(channelId: string, messageId: string, guildId: string): Promise<void> {
		if (await this.repo.getStarboard(messageId)) await this.sync(channelId, messageId, guildId);
	}

	/** Al borrarse el original, borra su entrada. */
	async remove(messageId: string): Promise<void> {
		const entryId = await this.repo.getStarboard(messageId).catch(() => null);
		if (!entryId) return;
		await this.discord.deleteMessage(CONFIG.CHANNELS.STARBOARD, entryId).catch(() => {});
		await this.repo.deleteStarboard(messageId).catch(() => {});
	}

	private async isIgnored(channelId: string): Promise<boolean> {
		const ignored = ignoredChannels();
		if (ignored.includes(channelId)) return true;
		const channel = await this.discord.fetchChannel(channelId);
		if (!channel || channel.nsfw) return true;
		if (channel.parentId) {
			if (ignored.includes(channel.parentId)) return true;
			const parent = await this.discord.fetchChannel(channel.parentId);
			if (parent?.nsfw) return true;
		}
		return false;
	}

	private async update(channelId: string, messageId: string, guildId: string): Promise<void> {
		if (await this.isIgnored(channelId)) return;
		const existing = await this.repo.getStarboard(messageId);
		const message = await this.discord.fetchMessage(channelId, messageId, true);
		if (!message) {
			if (existing) await this.remove(messageId);
			return;
		}
		if (message.authorBot) return;

		const users = await this.discord.fetchReactionUsers(channelId, messageId, CONFIG.EMOJIS.STAR);
		const count = users.filter((user) => !user.bot && user.id !== message.authorId).length;
		const { THRESHOLD, REMOVE_BELOW } = CONFIG.STARBOARD;

		if (count < THRESHOLD && !existing) return;
		if (existing && count < REMOVE_BELOW) {
			await this.remove(messageId);
			return;
		}

		const payload = { ...starboardCard({ count, guildId, message }) };
		if (existing) {
			try {
				await this.discord.editMessage(CONFIG.CHANNELS.STARBOARD, existing, payload);
				return;
			} catch {
				// La entrada se borró a mano: se publica de nuevo
			}
		}
		const posted = await this.discord.sendMessage(CONFIG.CHANNELS.STARBOARD, payload);
		await this.repo.setStarboard(messageId, posted.id, channelId);
	}
}
