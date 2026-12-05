import { createEvent } from "seyfert";
import { getRuntime } from "@/core/container";

export default createEvent({
	data: { once: false, name: "guildMemberRemove" },
	async run(member) {
		const runtime = getRuntime();
		const guildId = member.guildId;
		const userId = "id" in member ? member.id : member.user.id;
		const latestJoin = await runtime.repos.invites
			.findLatestJoin(userId, guildId)
			.catch(() => null);
		if (latestJoin?.inviterId) {
			await runtime.repos.invites.decrementStat(latestJoin.inviterId, guildId).catch(() => {});
		}
	},
});
