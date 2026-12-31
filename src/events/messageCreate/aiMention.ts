import type { Message, UsingClient } from "seyfert";
import { pingouService } from "@/services/pingou";
import { commandMention } from "@/utils/commandMention";

// Pedidos de olvidar o borrar la conversación con Pingou. Se responden sin
// IA para que el modelo no diga "ya lo olvidé" cuando no puede hacerlo.
const FORGET_REQUEST = new RegExp(
	[
		String.raw`\bolv[ií]da(r|te|lo|me|rlo)?\b.{0,40}\b(todo|esto|eso|nuestra|la conversaci[oó]n|el historial|lo anterior|de m[ií]|lo que (te )?(dije|hablamos|pregunt[eé]))`,
		String.raw`\bborr(a|á|ar|es|alo)(?=\s).{0,30}\b(nuestra|tu|mi) (conversaci[oó]n|historial|memoria|chat)\b`,
	].join("|"),
	"i",
);

/**
 * Le pasa a la IA los mensajes que mencionan al bot o responden a uno suyo.
 * En una respuesta con el ping activado Discord también incluye al bot en las
 * menciones; con el ping apagado el texto llega vacío y no hay nada que leer.
 * Devuelve true si el mensaje era para el bot, para cortar la cadena.
 */
export async function handleAiMention(
	message: Message,
	client: UsingClient,
): Promise<boolean> {
	if (!message.mentions.users.some((u) => u.id === client.me.id)) return false;

	if (!message.attachments.length && FORGET_REQUEST.test(message.content)) {
		const forget = await commandMention(client, "olvidar");
		await message
			.reply({
				content: `Eso no lo puedo borrar yo. Usa ${forget} y confirma: ahí se borra lo que hablamos y lo que recuerdo de ti.`,
				allowed_mentions: { parse: [], replied_user: true },
			})
			.catch((err) => console.error("Error sending forget notice:", err));
		return true;
	}

	// El turno puede tardar: corre aparte para no frenar el evento
	pingouService
		.handleMessage(message, client)
		.catch((err) => console.error("Error handling AI mention:", err));
	return true;
}
