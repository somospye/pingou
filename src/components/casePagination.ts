import { ComponentCommand, type ComponentContext } from "seyfert";
import { getRuntime } from "@/core/container";
import { casePaginationRow } from "@/discord/components";
import { parseCaseButton } from "@/discord/customIds";
import { casesEmbed } from "@/discord/embeds";
import { displayUser } from "@/discord/users";
import { clampPage, getCasesChunk, getTotalCasePages } from "@/utils/moderation";

export default class CasePagination extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return parseCaseButton(ctx.customId) !== null;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const parsed = parseCaseButton(ctx.customId);
		const guildId = ctx.guildId;
		if (!parsed || !guildId) return;

		const cases = await getRuntime().services.moderation.getUserCases(parsed.userId, guildId);
		const totalPages = getTotalCasePages(cases.length);
		const page = clampPage(
			parsed.action === "next" ? parsed.page + 1 : parsed.page - 1,
			totalPages,
		);
		const target = await displayUser(ctx.client, parsed.userId);

		await ctx.update({
			embeds: [
				casesEmbed({
					targetTag: target.tag,
					targetId: parsed.userId,
					totalCases: cases.length,
					page,
					totalPages,
					cases: getCasesChunk(cases, page).map((item) => ({
						id: item.id,
						type: item.type,
						reason: item.reason,
						moderatorId: item.moderatorId,
						createdAt: item.createdAt,
					})),
				}),
			],
			components: [casePaginationRow(parsed.userId, page, totalPages)],
		});
	}
}
