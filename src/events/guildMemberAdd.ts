import { createEvent } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { memberJoinEmbed } from "@/discord/embeds";

export default createEvent({
	data: { once: false, name: "guildMemberAdd" },
	async run(member, client) {
		const runtime = getRuntime();
		await runtime.repos.users.findOrCreate(member.id).catch(() => {});
		await runtime.services.voiceRestrict
			.apply(member.id, member.guildId)
			.catch((error) => runtime.logger.error({ error }, "failed to apply voice restriction"));

		const invite = await runtime.services.invites
			.detectUsedInvite(member.guildId)
			.catch(() => null);
		let inviterStats: { totalInvites: number; currentMembers: number } | null = null;
		if (invite?.inviterId) {
			await runtime.repos.invites
				.logJoin(invite.code, invite.inviterId, member.id, member.guildId)
				.catch(() => {});
			await runtime.repos.invites.incrementStat(invite.inviterId, member.guildId).catch(() => {});
			inviterStats = await runtime.repos.invites
				.getStat(invite.inviterId, member.guildId)
				.catch(() => null);
		} else if (invite) {
			await runtime.repos.invites
				.logJoin(invite.code, null, member.id, member.guildId)
				.catch(() => {});
		}

		if (!CONFIG.CHANNELS.JOIN_LOG) return;
		await client.messages
			.write(CONFIG.CHANNELS.JOIN_LOG, {
				embeds: [
					memberJoinEmbed({
						userId: member.id,
						username: member.username,
						avatarUrl: member.user.avatarURL(),
						inviteCode: invite?.code ?? null,
						inviterId: invite?.inviterId ?? null,
						inviteUses: invite?.uses ?? null,
						inviteMaxUses: invite?.maxUses ?? null,
						inviteMaxAge: invite?.maxAge ?? null,
						inviteCreatedAt: invite?.createdAt ?? null,
						inviterStats,
					}),
				],
			})
			.catch(() => {});
	},
});
