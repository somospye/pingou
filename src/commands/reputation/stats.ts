import { Command, type CommandContext, createUserOption, Declare, Options } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { ephemeral, errorCard, repStatsCard } from "@/discord/cards";

const options = {
	usuario: createUserOption({
		description: "Usuario del que ver las stats (por defecto, tú mismo)",
		required: false,
	}),
};

@Declare({
	name: "stats",
	description: "Ve cuántos puntos de reputación tenés vos o algún usuario",
})
@Options(options)
export default class StatsCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const target = ctx.options.usuario ?? ctx.author;
		if (ctx.options.usuario?.bot) {
			return ctx.write({ ...ephemeral(errorCard("Error", "Los bots no tienen reputación.")) });
		}

		const points = await getRuntime().repos.users.getRep(target.id);
		const sorted = [...CONFIG.REP_TIERS].sort((a, b) => b.minPoints - a.minPoints);
		const currentTier = sorted.find((tier) => points >= tier.minPoints) ?? null;
		const nextTier =
			sorted
				.slice()
				.reverse()
				.find((tier) => points < tier.minPoints) ?? null;

		await ctx.write({
			...ephemeral(
				repStatsCard({
					userId: target.id,
					username: target.username,
					avatarUrl: target.avatarURL(),
					points,
					currentTier,
					nextTier,
				}),
			),
		});
	}
}
