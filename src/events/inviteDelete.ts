import { createEvent } from "seyfert";
import { getRuntime } from "@/core/container";

export default createEvent({
	data: { once: false, name: "inviteDelete" },
	async run(invite) {
		if (!invite.guildId) return;
		getRuntime().services.invites.cacheRemove(invite.code, invite.guildId);
	},
});
