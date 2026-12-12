import { createEvent } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { handleAdGuard } from "./adGuard";
import { handleAiMention } from "./aiMention";
import { handleAutoThread } from "./autoThread";
import { handleMemes } from "./memes";
import { handleThanks } from "./thanks";

export default createEvent({
	data: { once: false, name: "messageCreate" },
	async run(message, client) {
		if (message.author.id === CONFIG.OTHER.DISBOARD_ID) {
			await getRuntime().services.bump.handleBump(message);
			return;
		}
		if (message.author.bot) return;

		await handleMemes(message, client);

		if (await handleAdGuard(message, client)) return;
		if (await handleAutoThread(message, client)) return;
		if (await handleAiMention(message, client)) return;
		await handleThanks(message, client);
	},
});
