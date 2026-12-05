import {
	Command,
	type CommandContext,
	createStringOption,
	createUserOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { errorEmbed, successEmbed, warnDMEmbed } from "@/discord/embeds";
import { enforceLimit, notifyWithFallback, validateTarget } from "./flow";

const options = {
	usuario: createUserOption({ description: "El usuario a advertir", required: true }),
	razon: createStringOption({
		description: "Razón de la advertencia",
		required: true,
		min_length: 3,
	}),
};

@Declare({
	name: "warn",
	description: "Envía una advertencia a un usuario",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class WarnCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { usuario, razon } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId) return;
		if (usuario.bot) {
			return ctx.write({
				embeds: [errorEmbed("Error", "No podés realizar esta acción sobre un bot.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		await ctx.deferReply(true);
		if (!(await enforceLimit(ctx, "warn"))) return;
		if (!(await validateTarget(ctx, usuario.id, false, "No puedes advertirte a ti mismo.")).ok)
			return;

		const runtime = getRuntime();
		const action = await runtime.services.moderation.logAction({
			type: "warn",
			targetUserId: usuario.id,
			moderatorId: ctx.author.id,
			guildId,
			reason: razon,
		});
		const guildName = await runtime.discord.fetchGuildName(guildId).catch(() => "el servidor");
		await notifyWithFallback(
			usuario.id,
			{
				embeds: [
					warnDMEmbed({
						guildName,
						reason: razon,
						caseId: action.id,
						moderatorTag: ctx.author.username,
					}),
				],
			},
			"Recibiste una advertencia pero tenías los MD cerrados. Revisá `/cases`.",
		);

		await runtime.services.moderation.sendAuditLog({
			caseId: action.id,
			type: "warn",
			targetUserId: usuario.id,
			targetTag: usuario.username,
			moderatorId: ctx.author.id,
			moderatorTag: ctx.author.username,
			reason: razon,
			targetAvatar: usuario.avatarURL(),
		});

		const warns = await runtime.services.moderation.getUserWarns(usuario.id, guildId);
		await ctx.editOrReply({
			embeds: [
				successEmbed(
					"Advertencia Registrada",
					`**${usuario.username}** advertido.\nCaso: #${action.id}\nWarns activos: ${warns.length}`,
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
