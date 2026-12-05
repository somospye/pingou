import { Command, type CommandContext, Declare, Middlewares } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { successEmbed } from "@/discord/embeds";

@Declare({
	name: "delinvites",
	description: "Eliminar todas las invitaciones del servidor (excepto vanity)",
	props: { requiredRoles: [CONFIG.ROLES.ADMIN] },
})
@Middlewares(["auth"])
export default class DelInvitesCommand extends Command {
	override async run(ctx: CommandContext) {
		const guildId = ctx.guildId;
		if (!guildId) return;
		await ctx.deferReply(true);

		const [guild, allInvites] = await Promise.all([
			ctx.client.guilds.fetch(guildId).catch(() => null),
			ctx.client.invites.guilds.list(guildId).catch(() => []),
		]);
		const vanityCode = guild?.vanityUrlCode;
		const invites = (Array.isArray(allInvites) ? allInvites : Object.values(allInvites)) as Array<{
			code: string;
		}>;
		const toDelete = invites.filter((invite) => invite.code !== vanityCode);
		let deleted = 0;
		for (const invite of toDelete) {
			await ctx.client.invites.delete(invite.code).catch(() => {});
			getRuntime().services.invites.cacheRemove(invite.code, guildId);
			deleted += 1;
		}

		await ctx.editOrReply({
			embeds: [
				successEmbed(
					"Invitaciones eliminadas",
					`Se eliminaron **${deleted}** invitaciones.${vanityCode ? ` Se conservó la vanity \`${vanityCode}\`.` : ""}`,
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
