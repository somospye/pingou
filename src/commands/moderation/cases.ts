import {
	Command,
	type CommandContext,
	createUserOption,
	Declare,
	Middlewares,
	Options,
} from "seyfert";
import { getRuntime } from "@/core/container";
import { casesCard, ephemeral, errorCard, withRows } from "@/discord/cards";
import { casePaginationRow } from "@/discord/components";
import { CASES_PER_PAGE, getCasesChunk, getTotalCasePages } from "@/utils/moderation";

const options = {
	usuario: createUserOption({
		description: "El usuario del que quieres ver los casos",
		required: true,
	}),
};

@Declare({ name: "cases", description: "Ve el historial de casos de un usuario" })
@Options(options)
@Middlewares(["auth"])
export default class CasesCommand extends Command {
	override async run(ctx: CommandContext<typeof options>) {
		const { usuario } = ctx.options;
		const guildId = ctx.guildId;
		if (!guildId) return;
		if (usuario.bot) {
			return ctx.write({
				...ephemeral(errorCard("Error", "Los bots no tienen historial de casos.")),
			});
		}

		await ctx.deferReply(true);
		const { moderation } = getRuntime().services;
		const allCases = await moderation.getUserCases(usuario.id, guildId);
		const totalPages = getTotalCasePages(allCases.length);
		const page = 1;
		const row = casePaginationRow(usuario.id, page, totalPages);

		await ctx.editOrReply({
			...withRows(
				ephemeral(
					casesCard({
						targetTag: usuario.username,
						targetId: usuario.id,
						totalCases: allCases.length,
						page,
						totalPages,
						cases: getCasesChunk(allCases, page).map((item) => ({
							id: item.id,
							type: item.type,
							reason: item.reason,
							moderatorId: item.moderatorId,
							createdAt: item.createdAt,
						})),
					}),
				),
				...(allCases.length > CASES_PER_PAGE ? [row] : []),
			),
		});
	}
}
