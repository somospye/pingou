import {
	Command,
	type CommandContext,
	createIntegerOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG, env } from "@/config";
import { pingouRepository } from "@/repositories/pingouRepository";
import { type KeyInfo, llm, shortError, utcDay } from "@/services/pingou/llm";
import { Embeds } from "@/utils/embeds";

const DAY_MS = 24 * 60 * 60 * 1000;
const TOP_USERS = 10;
const RESETS: Record<string, string> = {
	daily: "cada día",
	weekly: "cada semana",
	monthly: "cada mes",
};

const options = {
	dias: createIntegerOption({
		description: "De cuántos días, contando hoy (7 si no lo pones)",
		min_value: 1,
		max_value: CONFIG.AI.USER_USAGE_DAYS,
	}),
};

function usd(amount: number): string {
	const digits = { minimumFractionDigits: 2, maximumFractionDigits: 3 };
	return `${amount.toLocaleString("es", digits)} USD`;
}

function describeUse(use: { tokens: number; cost: number }): string {
	return `${usd(use.cost)}, ${use.tokens.toLocaleString("es")} tokens`;
}

function describeKey(key: KeyInfo): string {
	const spent = `Este mes: ${usd(key.usage_monthly)}`;
	if (key.limit === null) return `${spent}\nLa clave no tiene límite de gasto.`;
	const reset = key.limit_reset && RESETS[key.limit_reset];
	return `${spent}\nLímite de la clave: ${usd(key.limit)}${reset ? ` ${reset}` : ""}, quedan ${usd(key.limit_remaining ?? 0)}`;
}

async function keyStatus(): Promise<string> {
	if (!llm.configured) {
		return "Falta `OPENROUTER_API_KEY` en el host: la IA está apagada.";
	}
	try {
		return describeKey(await llm.keyInfo());
	} catch (err) {
		console.warn(`[ai] no se pudo leer la clave: ${shortError(err)}`);
		return "No se pudo consultar OpenRouter.";
	}
}

/** Cuánto se usa la IA, quién gasta más y cuánto cuesta. */
@Declare({
	name: "ai-usage",
	description: "Muestra cuánto se usa la IA de Pingou y quién gasta más",
	props: {
		requiredRoles: [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR],
	},
})
@Options(options)
@Middlewares(["auth"])
export default class AiUsageCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		await ctx.deferReply(true);
		const days = ctx.options.dias ?? 7;
		const now = Date.now();
		const since = utcDay(now - (days - 1) * DAY_MS);
		const [today, total, top, key] = await Promise.all([
			pingouRepository.usageOn(utcDay(now)),
			pingouRepository.usageSince(since),
			pingouRepository.topSpenders(since, TOP_USERS),
			keyStatus(),
		]);
		const nextDay = (Math.floor(now / DAY_MS) + 1) * (DAY_MS / 1000);
		const period = days === 1 ? "hoy" : `en ${days} días`;

		await ctx.editOrReply({
			embeds: [
				Embeds.successEmbed("Uso de la IA").addFields([
					{
						name: "Límite de hoy",
						value: `${today?.calls ?? 0} de ${env.AI_DAILY_CALL_LIMIT} llamadas al modelo\nSe reinicia <t:${nextDay}:R>`,
					},
					{
						name: `Total ${period}`,
						value: `${describeUse(total)}, ${total.calls} llamadas`,
					},
					{
						name: `Quién gastó más ${period}`,
						value:
							top
								.map(
									(user, i) =>
										`${i + 1}. <@${user.userId}> ${describeUse(user)}`,
								)
								.join("\n") || "Nadie.",
					},
					{ name: "OpenRouter", value: key },
				]),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
