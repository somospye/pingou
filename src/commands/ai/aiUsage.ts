import { Command, type CommandContext, Declare, Middlewares } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG, env } from "@/config";
import { pingouRepository } from "@/repositories/pingouRepository";
import { type KeyInfo, llm, shortError, utcDay } from "@/services/pingou/llm";
import { Embeds } from "@/utils/embeds";

const DAY_MS = 24 * 60 * 60 * 1000;
const TOP_USERS = 5;
const RESETS: Record<string, string> = {
	daily: "cada día",
	weekly: "cada semana",
	monthly: "cada mes",
};

function usd(amount: number): string {
	const digits = { minimumFractionDigits: 2, maximumFractionDigits: 3 };
	return `${amount.toLocaleString("es", digits)} USD`;
}

function describeKey(key: KeyInfo): string {
	const spent = `Este mes: ${usd(key.usage_monthly)}`;
	if (key.limit === null) return `${spent}\nLa clave no tiene límite de gasto.`;
	const reset = key.limit_reset && RESETS[key.limit_reset];
	return `${spent}\nLímite de la clave: ${usd(key.limit)}${reset ? ` ${reset}` : ""}, quedan ${usd(key.limit_remaining ?? 0)}`;
}

/** Cuánto se usa la IA, quién la usa más y cuánto cuesta. */
@Declare({
	name: "ai-usage",
	description: "Muestra cuánto se usa la IA de Pingou y cuánto cuesta",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR],
	},
})
@Middlewares(["auth"])
export default class AiUsageCommand extends Command {
	override async run(ctx: CommandContext) {
		await ctx.deferReply(true);
		const now = Date.now();
		const [today, week, top, key] = await Promise.all([
			pingouRepository.usageOn(utcDay(now)),
			pingouRepository.usageSince(utcDay(now - 6 * DAY_MS)),
			pingouRepository.topUsers(new Date(now - DAY_MS), TOP_USERS),
			llm.configured
				? llm
						.keyInfo()
						.then(describeKey)
						.catch((err) => {
							console.warn(`[ai] no se pudo leer la clave: ${shortError(err)}`);
							return "No se pudo consultar OpenRouter.";
						})
				: "Falta `OPENROUTER_API_KEY` en el host: la IA está apagada.",
		]);
		const nextDay = (Math.floor(now / DAY_MS) + 1) * (DAY_MS / 1000);
		const people = top.map(
			({ userId, messages }) => `\`${messages}\` <@${userId}>`,
		);

		await ctx.editOrReply({
			embeds: [
				Embeds.successEmbed("Uso de la IA").addFields([
					{
						name: "Hoy",
						value: `${today?.calls ?? 0} de ${env.AI_DAILY_CALL_LIMIT} llamadas al modelo (${usd(today?.cost ?? 0)})\nSe reinicia <t:${nextDay}:R>`,
					},
					{
						name: "Últimos 7 días",
						value: `${week.calls} llamadas (${usd(week.cost)})`,
					},
					{
						name: "Quién le habló más en 24 horas",
						value: people.join("\n") || "Nadie.",
					},
					{ name: "OpenRouter", value: key },
				]),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
