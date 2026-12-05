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

const MAX_TIMEOUT_SECONDS = 28 * 24 * 60 * 60;

const options = {
	usuario: createUserOption({ description: "El usuario a silenciar", required: true }),
	tipo: createStringOption({
		description: "Tipo de mute",
		required: true,
		choices: [
			{ name: "Chat (texto)", value: "chat" },
			{ name: "Voz", value: "voice" },
		] as const,
	}),
	duracion: createStringOption({ description: "Duración (ej: 1s, 1m, 1h, 1d)", required: true }),
	razon: createStringOption({ description: "Razón del mute", required: true, min_length: 3 }),
};

@Declare({
	name: "mute",
	description: "Silencia a un usuario (chat o voz)",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class MuteCommand extends Command {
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

		const seconds = parseDurationToSeconds(duracion);
		if (seconds === null || seconds <= 0) {
			return ctx.write({
				embeds: [
					errorEmbed(
						"Formato Inválido",
						"La duración debe ser un número seguido de una unidad (s, m, h, d, w, mo, y). Ej: 1h, 30m, 1d.",
					),
				],
				flags: MessageFlags.Ephemeral,
			});
		}
		if (tipo === "chat" && seconds > MAX_TIMEOUT_SECONDS) {
			return ctx.write({
				embeds: [errorEmbed("Duración Inválida", "El máximo para un mute de chat es de 28 días.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		await ctx.deferReply(true);
		if (!(await enforceLimit(ctx, "mute"))) return;
		if (!(await validateTarget(ctx, usuario.id, true, "No puedes silenciarte a ti mismo.")).ok)
			return;

		const runtime = getRuntime();
		try {
			if (tipo === "chat") {
				await ctx.client.members.timeout(guildId, usuario.id, seconds * 1000, razon);
			} else {
				await ctx.client.members.edit(guildId, usuario.id, { mute: true }, razon);
				await runtime.services.moderation.scheduleVoiceMuteExpiry(usuario.id, guildId, seconds);
			}
		} catch {
			return ctx.editOrReply({
				embeds: [errorEmbed("Error", "Faltan permisos.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		const typeLabel = tipo === "chat" ? "Chat" : "Voz";
		const action = await runtime.services.moderation.logAction({
			type: "mute",
			targetUserId: usuario.id,
			moderatorId: ctx.author.id,
			guildId,
			reason: razon,
			duration: seconds,
			extra: `Tipo: ${typeLabel}`,
		});
		const durationLabel = formatDuration(seconds);
		await notifyWithFallback(
			usuario.id,
			{ content: `Has sido silenciado (${typeLabel}) por ${durationLabel}.\nRazón: ${razon}` },
			`Has sido silenciado (${typeLabel}) por ${durationLabel}. (MDs cerrados)`,
		);
		await runtime.services.moderation.sendAuditLog({
			caseId: action.id,
			type: "mute",
			targetUserId: usuario.id,
			targetTag: usuario.username,
			moderatorId: ctx.author.id,
			moderatorTag: ctx.author.username,
			reason: razon,
			duration: seconds,
			extra: `Tipo: ${typeLabel}`,
			targetAvatar: usuario.avatarURL(),
		});

		await ctx.editOrReply({
			embeds: [
				successEmbed(
					"Usuario Silenciado",
					`**${usuario.username}** silenciado (${typeLabel}) por ${durationLabel}.\nCaso: #${action.id}`,
				),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
