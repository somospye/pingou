import { Command, type CommandContext, createIntegerOption, Declare, Options } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { getRuntime } from "@/core/container";
import { repTopEmbed } from "@/discord/embeds";

const options = {
	limite: createIntegerOption({
		description: "Cantidad de usuarios a mostrar (por defecto 10)",
		required: false,
		min_value: 1,
		max_value: 50,
	}),
};

@Declare({ name: "top", description: "Muestra el top de usuarios con más reputación" })
@Options(options)
export default class TopCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const limit = ctx.options.limite ?? 10;
		const users = await getRuntime().repos.users.getTopRep(limit);
		await ctx.write({
			embeds: [
				repTopEmbed({ users: users.map((user) => ({ userId: user.userId, points: user.rep })) }),
			],
			flags: MessageFlags.Ephemeral,
		});
	}
}
