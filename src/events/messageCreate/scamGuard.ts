import type { Message, UsingClient } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";

const STAFF_ROLES = [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER];

/**
 * Anti-estafas. Un enlace de la lista de estafas se borra y el autor queda
 * silenciado con un MD para apelar; un mensaje sospechoso se avisa al staff.
 * El staff y sus canales quedan fuera: ahí se habla de estafas para avisar.
 * Necesita Message Content. Devuelve true si borró el mensaje.
 */
export async function handleScamGuard(message: Message, client: UsingClient): Promise<boolean> {
	const runtime = getRuntime();
	if (!runtime.env.ENABLE_MESSAGE_CONTENT || !message.guildId || message.author?.bot) return false;
	if (!message.content) return false;
	const staffChannels: readonly string[] = [CONFIG.CHANNELS.REPORTS, CONFIG.CHANNELS.MOD_LOG];
	if (staffChannels.includes(message.channelId)) return false;
	const roles = message.member?.roles.keys ?? [];
	if (STAFF_ROLES.some((role) => roles.includes(role))) return false;

	const verdict = await runtime.services.scamGuard.analyze({
		content: message.content,
		mentionsEveryone: Boolean(message.mentionEveryone),
	});

	if (verdict.kind === "scam") {
		await message
			.delete("Enlace de estafa")
			.catch((error) => runtime.logger.warn({ error }, "failed to delete scam message"));
		await runtime.services.scamGuard.punish({
			guildId: message.guildId,
			userId: message.author.id,
			userTag: message.author.username,
			userAvatar: message.author.avatarURL?.(),
			reason: "Enlace de estafa",
			detail: verdict.via ? `${verdict.domain} detrás de ${verdict.via}` : verdict.domain,
			moderatorId: client.me.id,
			moderatorTag: client.me.username,
		});
		return true;
	}

	if (verdict.kind === "suspect") {
		await runtime.services.scamGuard.alertSuspect({
			guildId: message.guildId,
			channelId: message.channelId,
			messageId: message.id,
			userId: message.author.id,
			userTag: message.author.username,
			content: message.content,
			reasons: verdict.reasons,
		});
	}
	return false;
}
