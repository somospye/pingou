import { createEvent } from "seyfert";
import { getRuntime } from "@/core/container";

export default createEvent({
	data: { once: false, name: "inviteCreate" },
	async run(invite) {
		if (!invite.guildId || !invite.inviter) return;
		await getRuntime().services.invites.trackCreated(
			invite.code,
			invite.inviter.id,
			invite.guildId,
		);
	},
});
