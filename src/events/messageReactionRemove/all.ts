import { createEvent } from "seyfert";
import { handleStarboard } from "../messageReactionAdd/starboard";

/** Alguien quitó todas las reacciones de un mensaje. */
export default createEvent({
	data: { once: false, name: "messageReactionRemoveAll" },
	async run(data) {
		await handleStarboard({
			channelId: data.channelId,
			messageId: data.messageId,
			guildId: data.guildId,
		});
	},
});
