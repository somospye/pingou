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
import { errorEmbed, successEmbed } from "@/discord/embeds";
import { formatDuration, parseDurationToSeconds } from "@/utils/duration";
import { enforceLimit, notifyWithFallback, validateTarget } from "./flow";

const options = {
	usuario: createUserOption({
		description: "El usuario al que aplicar la restricción",
		required: true,
	}),
	tipo: createStringOption({
		description: "Tipo de restricción",
		required: true,
		choices: [
			{ name: "Voz", value: "VOZ" },
			{ name: "Foros", value: "FOROS" },
			{ name: "Empleos", value: "EMPLEOS" },
		] as const,
	}),
	duracion: createStringOption({
		description: "Duración (ej: 1h, 0 para permanente)",
		required: true,
	}),
	razon: createStringOption({
		description: "Razón de la restricción",
		required: true,
		min_length: 3,
	}),
};

@Declare({
	name: "restrict",
	description: "Aplica un rol de restricción específico",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class RestrictCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { usuario, tipo, duracion, razon } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId) return;
		if (usuario.bot) {
			return ctx.write({
				embeds: [errorEmbed("Error", "No podés realizar esta acción sobre un bot.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		let seconds: number | null = null;
		if (duracion.trim() !== "0") {
			seconds = parseDurationToSeconds(duracion);
			if (seconds === null || seconds <= 0) {
				return ctx.write({
					embeds: [
						errorEmbed("Formato Inválido", "Usá una duración como 1h, 30m o 0 para permanente."),
					],
					flags: MessageFlags.Ephemeral,
				});
			}
		}

		await ctx.deferReply(true);
		if (!(await enforceLimit(ctx, "restrict"))) return;
		if (!(await validateTarget(ctx, usuario.id, true, "No puedes restringirte a ti mismo.")).ok)
			return;

		const roleId = CONFIG.RESTRICTIONS[tipo];
		if (!roleId) {
			return ctx.editOrReply({
				embeds: [errorEmbed("Error", "Rol no configurado.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		const runtime = getRuntime();
		try {
			await ctx.client.members.addRole(guildId, usuario.id, roleId);
		} catch {
			return ctx.editOrReply({
				embeds: [errorEmbed("Error", "Faltan permisos.")],
				flags: MessageFlags.Ephemeral,
			});
		}
		if (seconds && seconds > 0) {
			await runtime.services.moderation.scheduleRestrictExpiry(
				usuario.id,
				guildId,
				roleId,
				seconds,
			);
		}

		const action = await runtime.services.moderation.logAction({
			type: "restrict",
			targetUserId: usuario.id,
			moderatorId: ctx.author.id,
			guildId,
			reason: razon,
			duration: seconds ?? undefined,
			extra: `Restricción: ${tipo}`,
		});

		const durationLabel = seconds ? formatDuration(seconds) : "Permanente";
		await notifyWithFallback(
			usuario.id,
			{
				content: `Se te aplicó una restricción de ${tipo}${seconds ? ` por ${durationLabel}` : " permanente"}.\nRazón: ${razon}`,
			},
			`Restricción de ${tipo}${seconds ? ` por ${durationLabel}` : " permanente"}. (MDs cerrados)`,
		);
		await runtime.services.moderation.sendAuditLog({
			caseId: action.id,
			type: "restrict",
			targetUserId: usuario.id,
			targetTag: usuario.username,
			moderatorId: ctx.author.id,
			moderatorTag: ctx.author.username,
			reason: razon,
			extra: `Tipo: ${tipo} (${durationLabel})`,
			targetAvatar: usuario.avatarURL(),
		});

		await ctx.editOrReply({
			embeds: [
				successEmbed(
					"Restricción Aplicada",
					`**${usuario.username}** con restricción de **${tipo}** por ${durationLabel}.\nCaso: #${action.id}`,
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
