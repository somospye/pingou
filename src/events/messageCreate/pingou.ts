import type { Message, UsingClient } from "seyfert";
import { getRuntime } from "@/core/container";
import { buildIncoming, previousMessages } from "@/discord/pingouMessages";
import { transcribe } from "@/services/pingou/media";

/**
 * Le pasa el mensaje a la IA de Pingou. El turno del agente puede tardar, así
 * que corre aparte. Devuelve true si mencionaron al bot (entonces el mensaje
 * es para él y no cuenta como agradecimiento a otra persona).
 */
export async function handlePingou(message: Message, client: UsingClient): Promise<boolean> {
	const runtime = getRuntime();
	const mentioned = message.mentions.users.some((user) => user.id === client.me.id);
	if (!runtime.pingou.enabled) return false;
	const work = async () => {
		const envelope = {
			authorId: message.author.id,
			isDM: !message.guildId,
			mentionsBot: mentioned,
			replyToId: message.messageReference?.messageId,
			content: message.content ?? "",
		};
		if (!(await runtime.pingou.mayRead(envelope)))
			return runtime.pingou.passBy(message.channelId, message.author.id);
		await runtime.pingou.loadHistory(message.channelId, () => previousMessages(message, client));
		const incoming = await buildIncoming(message, client, {
			fetcher: fetch,
			transcribe: async (name, data) =>
				(await runtime.pingou.mayTranscribe(message.channelId, envelope))
					? transcribe(runtime.pingouContext, name, data)
					: null,
		});
		if (incoming) await runtime.pingou.handleMessage(incoming);
	};
	void work().catch((error: unknown) =>
		runtime.logger.error({ error }, "pingou failed to handle message"),
	);
	return mentioned;
}
