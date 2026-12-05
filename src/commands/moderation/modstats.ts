import {
	Command,
	type CommandContext,
	createStringOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG, PERIOD_LABELS } from "@/config";
import { getRuntime } from "@/core/container";
import type { Period } from "@/core/types";
import { modStatsEmbed, modTopEmbed } from "@/discord/embeds";

const options = {
	periodo: createStringOption({
		description: "Período de tiempo a consultar",
		required: true,
		choices: [
			{ name: "Semanal (últimos 7 días)", value: "weekly" },
			{ name: "Mensual (últimos 30 días)", value: "monthly" },
			{ name: "Todo el tiempo", value: "all" },
		] as const,
	}),
	vista: createStringOption({
		description: "Qué quieres ver",
		required: true,
		choices: [
			{ name: "📊 Estadísticas por tipo", value: "stats" },
			{ name: "🏆 Top moderadores", value: "top" },
		] as const,
	}),
};

@Declare({
	name: "modstats",
	description: "Estadísticas y top de moderación del servidor",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class ModStatsCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { periodo, vista } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId) return;

		await ctx.deferReply(true);
		const period = periodo as Period;
		const periodLabel = PERIOD_LABELS[period];
		const { moderation } = getRuntime().services;

		if (vista === "stats") {
			const stats = await moderation.getStats(guildId, period);
			const guildName = await getRuntime()
				.discord.fetchGuildName(guildId)
				.catch(() => guildId);
			await ctx.editOrReply({
				embeds: [
					modStatsEmbed({
						period: periodLabel,
						stats: stats.map((item) => ({ type: item.type, total: Number(item.total) })),
						guildName,
					}),
				],
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		const top = await moderation.getTopModerators(guildId, period);
		await ctx.editOrReply({
			embeds: [modTopEmbed({ period: periodLabel, moderators: top })],
			flags: MessageFlags.Ephemeral,
		});
	}
}
