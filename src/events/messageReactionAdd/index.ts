import { createEvent } from "seyfert";
import { handlePepedown } from "./pepedown";
import { handlePingouReaction } from "./pingou";
import { handleStarboard } from "./starboard";

export default createEvent({
	data: { once: false, name: "messageReactionAdd" },
	async run(reaction, client) {
		await handleStarboard(reaction);
		await handlePepedown(reaction, client);
		await handlePingouReaction(reaction, true);
	},
});
