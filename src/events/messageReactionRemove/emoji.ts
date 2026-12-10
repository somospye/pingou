import { createEvent } from "seyfert";
import { handleStarboard } from "../messageReactionAdd/starboard";

/** Alguien quitó todas las reacciones de un emoji de un mensaje. */
export default createEvent({
	data: { once: false, name: "messageReactionRemoveEmoji" },
	async run(data) {
		await handleStarboard(data);
	},
});
