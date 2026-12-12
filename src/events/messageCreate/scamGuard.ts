import type { Message, UsingClient } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";

/**
 * Anti-estafas. Un enlace de la lista de estafas se borra y el autor queda
 * silenciado con un MD para apelar; un mensaje sospechoso se avisa al staff.
 * Si el bot no puede silenciar al autor (dueño, administradores o un rol más
 * alto), el mensaje se borra igual y se reporta en moderación. Los canales
 * del staff quedan fuera porque ahí se habla de estafas para avisar.
 * Necesita Message Content. Devuelve true si borró el mensaje.
 */
export async function handleScamGuard(message: Message, client: UsingClient): Promise<boolean> {
	const runtime = getRuntime();
	if (!runtime.env.ENABLE_MESSAGE_CONTENT || !message.guildId || message.author?.bot) return false;
	if (!message.content) return false;
	const staffChannels: readonly string[] = [CONFIG.CHANNELS.REPORTS, CONFIG.CHANNELS.MOD_LOG];
	if (staffChannels.includes(message.channelId)) return false;

	const verdict = await runtime.services.scamGuard.analyze({
		content: message.content,
		mentionsEveryone: Boolean(message.mentionEveryone),
	});
	if (verdict.kind === "clean") return false;

	if (verdict.kind === "scam") {
		await message
			.delete("Enlace de estafa")
			.catch((error) => runtime.logger.warn({ error }, "failed to delete scam message"));
		await runtime.services.scamGuard.punish({
			guildId: message.guildId,
			channelId: message.channelId,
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

	await runtime.services.scamGuard.alertSuspect({
		guildId: message.guildId,
		channelId: message.channelId,
		messageId: message.id,
		userId: message.author.id,
		userTag: message.author.username,
		content: message.content,
		reasons: verdict.reasons,
	});
	return false;
}
