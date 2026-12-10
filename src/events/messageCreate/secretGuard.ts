import type { Message } from "seyfert";
import { getRuntime } from "@/core/container";

/**
 * Borra mensajes con claves expuestas (en el texto o en archivos de texto) y
 * avisa al autor para que las revoque. Necesita Message Content: sin ese
 * intent el texto y los adjuntos llegan vacíos, así que queda apagado.
 * Devuelve true si borró el mensaje, para cortar la cadena.
 */
export async function handleSecretGuard(message: Message): Promise<boolean> {
	const runtime = getRuntime();
	if (!runtime.env.ENABLE_MESSAGE_CONTENT || !message.guildId || message.author?.bot) return false;

	const attachments = (message.attachments ?? []).map((attachment) => ({
		url: attachment.url,
		filename: attachment.filename,
		contentType: attachment.contentType,
		size: attachment.size,
	}));
	if (!message.content && attachments.length === 0) return false;

	const scan = await runtime.services.secretGuard.scan({
		content: message.content ?? "",
		attachments,
	});
	if (scan.findings.length === 0) return false;

	await message
		.delete("Mensaje con claves expuestas")
		.catch((error) => runtime.logger.warn({ error }, "failed to delete message with secrets"));
	await runtime.services.secretGuard.report({
		userId: message.author.id,
		userTag: message.author.username,
		channelId: message.channelId,
		scan,
	});
	return true;
}
