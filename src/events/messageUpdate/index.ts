import { createEvent, type Message } from "seyfert";
import { getRuntime } from "@/core/container";
import { handleScamGuard } from "../messageCreate/scamGuard";
import { handleSecretGuard } from "../messageCreate/secretGuard";

export default createEvent({
	data: { once: false, name: "messageUpdate" },
	async run([message], client) {
		if (message.author?.bot) return;
		// Editar un mensaje para agregarle una clave también cuenta
		if (await handleSecretGuard(message as Message)) return;
		if (await handleScamGuard(message as Message, client)) return;
		// Si el mensaje está en el starboard, su entrada muestra el texto nuevo
		const runtime = getRuntime();
		if (runtime.env.ENABLE_MESSAGE_CONTENT && message.guildId) {
			await runtime.services.starboard
				.refreshIfPosted(message.channelId, message.id, message.guildId)
				.catch((error) => runtime.logger.warn({ error }, "failed to refresh starboard entry"));
		}
	},
});
