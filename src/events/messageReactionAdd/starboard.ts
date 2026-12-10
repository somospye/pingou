import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";

/**
 * Cualquier cambio en las ⭐ de un mensaje (agregar, quitar, limpiar) vuelve
 * a calcular su entrada del starboard. Sin Message Content el texto y los
 * adjuntos llegan vacíos (y desde abril de 2026 tampoco se puede reenviar
 * un mensaje que el bot no puede leer), así que queda apagado.
 */
export async function handleStarboard(reaction: {
	channelId: string;
	messageId: string;
	guildId?: string;
	emoji?: { name?: string | null };
}): Promise<void> {
	const runtime = getRuntime();
	if (!runtime.env.ENABLE_MESSAGE_CONTENT || !CONFIG.CHANNELS.STARBOARD || !reaction.guildId)
		return;
	if (reaction.emoji && reaction.emoji.name !== CONFIG.EMOJIS.STAR) return;
	await runtime.services.starboard.sync(reaction.channelId, reaction.messageId, reaction.guildId);
}
