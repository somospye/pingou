import {
	Command,
	type CommandContext,
	createUserOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { errorEmbed, invitesEmbed } from "@/discord/embeds";

const options = {
	usuario: createUserOption({ description: "El usuario a consultar", required: true }),
};

@Declare({
	name: "invites",
	description: "Ver las invitaciones de un usuario",
	props: { requiredRoles: [CONFIG.ROLES.ADMIN] },
})
@Options(options)
@Middlewares(["auth"])
export default class InvitesCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { usuario } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId) return;
		if (usuario.bot) {
			return ctx.write({
				embeds: [errorEmbed("Error", "Los bots no tienen invitaciones.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		await ctx.deferReply(true);
		const { invites } = getRuntime().repos;
		const [dbInvites, joins] = await Promise.all([
			invites.findByInviter(usuario.id, guildId),
			invites.findJoinsByInviter(usuario.id, guildId),
		]);
		await ctx.editOrReply({
			embeds: [invitesEmbed({ username: usuario.username, invites: dbInvites, joins })],
			flags: MessageFlags.Ephemeral,
		});
	}
}
