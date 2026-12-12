import { createEvent } from "seyfert";
import { handlePingouReaction } from "../messageReactionAdd/pingou";
import { handleStarboard } from "../messageReactionAdd/starboard";

export default createEvent({
	data: { once: false, name: "messageReactionRemove" },
	async run(reaction) {
		await handleStarboard(reaction);
		await handlePingouReaction(reaction, false);
	},
});
