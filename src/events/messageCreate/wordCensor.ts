import type { Message, UsingClient } from "seyfert";
import { getRuntime } from "@/core/container";
import { repostAsUser } from "@/discord/webhooks";

export async function handleWordCensor(message: Message, client: UsingClient): Promise<boolean> {
	const runtime = getRuntime();
	if (!runtime.env.FEATURE_CENSOR || runtime.services.censor.list.length === 0) return false;

	const censored = runtime.services.censor.censor(message.content ?? "");
	if (!censored) return false;

	const displayName = message.member?.displayName ?? message.author.username;
	await message.delete("Blacklisted word censored").catch((error) => {
		runtime.logger.error({ error }, "failed to delete censored message");
	});

	try {
		await repostAsUser(client, message, censored);
	} catch (error) {
		runtime.logger.error({ error }, "failed to repost censored message");
		await client.messages
			.write(message.channelId, { content: `**${displayName}:** ${censored}` })
			.catch(() => {});
	}
	return true;
}
