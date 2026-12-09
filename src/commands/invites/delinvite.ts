import {
	Command,
	type CommandContext,
	createStringOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { ephemeral, errorCard, successCard } from "@/discord/cards";

const options = {
	codigo: createStringOption({
		description: "Código de la invitación (ej: abc123)",
		required: true,
		min_length: 2,
	}),
};

@Declare({
	name: "delinvite",
	description: "Eliminar una invitación del servidor",
	props: { requiredRoles: [CONFIG.ROLES.ADMIN] },
})
@Options(options)
@Middlewares(["auth"])
export default class DelInviteCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const code = ctx.options.codigo.trim();
		const guildId = ctx.guildId;
		if (!guildId) return;
		await ctx.deferReply(true);

		const guild = await ctx.client.guilds.fetch(guildId).catch(() => null);
		if (guild?.vanityUrlCode === code) {
			return ctx.editOrReply({
				...ephemeral(
					errorCard("No permitido", `La invite vanity \`${code}\` no puede eliminarse.`),
				),
			});
		}

		try {
			await ctx.client.invites.delete(code);
			getRuntime().services.invites.cacheRemove(code, guildId);
			await ctx.editOrReply({
				...ephemeral(
					successCard("Invitación eliminada", `La invitación \`${code}\` fue eliminada.`),
				),
			});
		} catch {
			await ctx.editOrReply({
				...ephemeral(
					errorCard(
						"Error",
						`No se pudo eliminar \`${code}\`. Verificá que exista y que el bot tenga permisos.`,
					),
				),
			});
		}
	}
}
