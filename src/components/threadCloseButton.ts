import { ComponentCommand, type ComponentContext } from "seyfert";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { CUSTOM_IDS, parseThreadClose } from "@/discord/customIds";
import { threadClosedEmbed } from "@/discord/embeds";
import { buildCloseConfirm, buildStatus, NOTICES } from "@/discord/notices";

const CLOSED_PREFIX = "🔒 ";
const STAFF_ROLES = [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR];

export default class ThreadCloseButton extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return parseThreadClose(ctx.customId) !== null || ctx.customId === CUSTOM_IDS.threadCloseCancel;
	}

	override async run(ctx: ComponentContext<"Button">) {
		if (ctx.customId === CUSTOM_IDS.threadCloseCancel) {
			return ctx.update(buildStatus("Cancelado", "El hilo sigue abierto."));
		}
		const parsed = parseThreadClose(ctx.customId);
		if (!parsed) return ctx.update(buildStatus("Acción inválida"));

		const notice = NOTICES[parsed.kind];
		const isAuthor = ctx.author.id === parsed.authorId;
		const roles = ctx.member?.roles.keys ?? [];
		const isStaff = STAFF_ROLES.some((role) => roles.includes(role));
		const fail = (title: string, detail?: string) =>
			parsed.confirm
				? ctx.update(buildStatus(title, detail))
				: ctx.write(buildStatus(title, detail, { ephemeral: true }));

		if (!isAuthor && !isStaff) {
			return fail("No puedes cerrar este hilo", "Solo quien publicó o el staff pueden hacerlo.");
		}

		const thread = await ctx.client.channels.fetch(ctx.channelId).catch(() => null);
		if (!thread || !thread.isThread()) {
			return fail("Este canal no es un hilo");
		}
		if (thread.name.startsWith(CLOSED_PREFIX)) {
			return fail("Este hilo ya está cerrado");
		}

		const byStaff = !isAuthor;
		if (!parsed.confirm) {
			return ctx.write(buildCloseConfirm(parsed.kind, parsed.authorId, byStaff));
		}

		await ctx.update(buildStatus("Hilo cerrado"));
		const closedBy = byStaff ? `el staff (<@${ctx.author.id}>)` : `<@${ctx.author.id}>`;
		await ctx.client.messages
			.write(thread.id, {
				...buildStatus(
					`🔒 ${notice.closedTitle}`,
					`La cerró ${closedBy}. Ya no se puede responder.`,
				),
				allowed_mentions: { parse: [] },
			})
			.catch(() => {});

		const threadName = thread.name;
		await ctx.client.channels
			.edit(
				thread.id,
				{
					name: `${CLOSED_PREFIX}${threadName}`.slice(0, 100),
					locked: true,
					archived: true,
				},
				{ reason: `Cerrado por ${ctx.author.username} (${byStaff ? "staff" : "autor"})` },
			)
			.catch(() => {});

		await getRuntime()
			.discord.sendMessage(CONFIG.CHANNELS.MOD_LOG, {
				embeds: [
					threadClosedEmbed({
						title: notice.closedTitle,
						threadId: thread.id,
						threadName,
						authorId: parsed.authorId,
						closedById: ctx.author.id,
						byStaff,
					}),
				],
			})
			.catch(() => {});
	}
}
