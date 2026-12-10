import { createEvent } from "seyfert";
import { handleStarboard } from "../messageReactionAdd/starboard";

export default createEvent({
	data: { once: false, name: "messageReactionRemove" },
	async run(reaction) {
		await handleStarboard(reaction);
	},
});
