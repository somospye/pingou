import { getRuntime } from "@/core/container";

/** Reacciones que ve la IA de Pingou, para medir cómo cayó lo que dijo. */
export async function handlePingouReaction(
	reaction: {
		messageId: string;
		channelId: string;
		userId: string;
		emoji: { id?: string | null; name?: string | null };
		member?: { user?: { bot?: boolean } } | null;
	},
	added: boolean,
): Promise<void> {
	const runtime = getRuntime();
	if (!runtime.pingou.enabled || reaction.member?.user?.bot) return;
	const name = reaction.emoji.name ?? "";
	if (!name) return;
	const data = {
		messageId: reaction.messageId,
		channelId: reaction.channelId,
		userId: reaction.userId,
		emoji: reaction.emoji.id ? `:${name}:` : name,
	};
	await (added ? runtime.pingou.handleReaction(data) : runtime.pingou.removeReaction(data)).catch(
		(error: unknown) => runtime.logger.error({ error }, "pingou failed to record reaction"),
	);
}
