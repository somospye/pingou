import {
	ActionRow,
	Button,
	ComponentCommand,
	type ComponentContext,
} from "seyfert";
import { ButtonStyle, MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { pendingRepRepository } from "@/repositories/pendingRepRepository";
import { RepDeniedError } from "@/repositories/reputationRepository";
import { reputationService } from "@/services/reputationService";
import { Embeds, hasEmbed } from "@/utils/embeds";

/** Otro clic tomó el pendiente antes que este. */
class PendingTakenError extends Error {}

type RawEmbed = {
	fields?: Array<{ name: string; value: string; inline?: boolean }>;
	[key: string]: unknown;
};

export default class RepButtons extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<typeof this.componentType>) {
		return (
			ctx.customId.startsWith("rep-approve-") ||
			ctx.customId === "rep-reject-all"
		);
	}

	override async run(ctx: ComponentContext<typeof this.componentType>) {
		const userRoles = ctx.member?.roles.keys ?? [];
		const canReview = [
			CONFIG.ROLES.ADMIN,
			CONFIG.ROLES.MODERATOR,
			CONFIG.ROLES.HELPER,
		].some((role) => role && userRoles.includes(role));

		if (!canReview) {
			return ctx.write({
				embeds: [Embeds.noPermissionsEmbed()],
				flags: MessageFlags.Ephemeral,
			});
		}

		if (ctx.customId.startsWith("rep-approve-")) {
			return this.handleApprove(ctx);
		}
		if (ctx.customId === "rep-reject-all") {
			return this.handleReject(ctx);
		}
	}

	private async handleApprove(
		ctx: ComponentContext<typeof this.componentType>,
	) {
		const notifMsgId = ctx.interaction.message.id;
		const index = ctx.customId.replace("rep-approve-", "");
		const pendingId = `${notifMsgId}-${index}`;
		const guildId = ctx.guildId;

		if (!guildId) {
			return ctx.write({
				embeds: [Embeds.errorEmbed("Error", "No se pudo obtener el servidor.")],
				flags: MessageFlags.Ephemeral,
			});
		}

		await ctx.deferUpdate();

		const alreadyProcessed = async () => {
			await this.refreshNotification(ctx);
			return ctx.followup({
				content: "Este punto de rep ya fue procesado.",
				flags: MessageFlags.Ephemeral,
			});
		};

		const pending = await pendingRepRepository.findById(pendingId);
		if (!pending) return alreadyProcessed();

		if (pending.receiverId === ctx.author.id) {
			return ctx.followup({
				content: "No puedes aprobar un punto de rep para ti.",
				flags: MessageFlags.Ephemeral,
			});
		}

		const isAdmin = (ctx.member?.roles.keys ?? []).includes(CONFIG.ROLES.ADMIN);

		let result: Awaited<
			ReturnType<typeof reputationService.addRepAndCheckRoles>
		>;
		try {
			result = await reputationService.addRepAndCheckRoles(ctx.client, {
				guildId,
				receiverId: pending.receiverId,
				giverId: ctx.author.id,
				limits: isAdmin ? undefined : "staff",
				// Tomar el pendiente dentro de la transacción: si la rep no se da,
				// el pendiente sigue ahí para aprobarlo después
				beforeInsert: async (tx) => {
					if (!(await pendingRepRepository.takeById(pendingId, tx))) {
						throw new PendingTakenError();
					}
				},
			});
		} catch (err) {
			if (err instanceof PendingTakenError) return alreadyProcessed();
			if (!(err instanceof RepDeniedError)) throw err;
			return ctx.followup({
				content: `**${err.title}**\n${err.detail}`,
				flags: MessageFlags.Ephemeral,
			});
		}
		const { points, addedRoles } = result;

		let receiverName = pending.receiverId;
		try {
			const member = await ctx.client.members.fetch(
				guildId,
				pending.receiverId,
			);
			receiverName = member.username ?? pending.receiverId;
		} catch {}

		if (addedRoles.length) {
			const roleNames = await Promise.all(
				addedRoles.map((roleId) =>
					ctx.client.roles
						.fetch(guildId, roleId)
						.then((r) => r?.name ?? roleId)
						.catch(() => roleId),
				),
			);

			await ctx.client.messages
				.write(pending.originalChannelId, {
					embeds: [
						Embeds.repRoleUpEmbed({
							userId: pending.receiverId,
							roleNames,
							points,
						}),
					],
				})
				.catch(console.error);
		}

		await reputationService
			.sendLogRep(ctx.client, {
				giverId: ctx.author.id,
				giverName: ctx.author.username,
				newRoles: addedRoles,
				points,
				receiverId: pending.receiverId,
				receiverName,
			})
			.catch(console.error);

		await this.refreshNotification(ctx, index);
	}

	/**
	 * Rehace los botones del aviso con los pendientes que quedan. Si se pasa
	 * `approvedIndex`, tacha esa línea y anota quién dio el rep.
	 */
	private async refreshNotification(
		ctx: ComponentContext<typeof this.componentType>,
		approvedIndex?: string,
	) {
		const notifMsgId = ctx.interaction.message.id;
		const remaining = await pendingRepRepository.findByMessageId(notifMsgId);
		const embeds = ctx.interaction.message.embeds;

		const existingEmbed = (hasEmbed(embeds) ? embeds[0] : {}) as RawEmbed;
		const fields = (existingEmbed.fields ?? []).map((f) => {
			if (approvedIndex === undefined || f.name !== "POSIBLES AYUDANTES") {
				return f;
			}
			const lines = f.value.split("\n");
			const btnIdx = Number(approvedIndex);
			if (lines[btnIdx] !== undefined) {
				lines[btnIdx] =
					`~~${lines[btnIdx]}~~ ✅ Rep dado por <@${ctx.author.id}>`;
			}
			return { ...f, value: lines.join("\n") };
		});
		const updatedEmbed = { ...existingEmbed, fields };

		const remainingButtons = remaining
			.sort((a, b) => a.id.localeCompare(b.id))
			.map((r) => {
				const idx = r.id.replace(`${notifMsgId}-`, "");
				return new Button()
					.setCustomId(`rep-approve-${idx}`)
					.setLabel(`${Number(idx) + 1}`)
					.setStyle(ButtonStyle.Primary);
			});

		const row = new ActionRow<Button>().setComponents([
			...remainingButtons,
			new Button()
				.setCustomId("rep-reject-all")
				.setLabel("Eliminar")
				.setStyle(ButtonStyle.Secondary),
		]);

		await ctx
			.editResponse({
				embeds: [updatedEmbed],
				components: [row],
			})
			.catch(console.error);
	}

	private async handleReject(ctx: ComponentContext<typeof this.componentType>) {
		const notifMsgId = ctx.interaction.message.id;

		await ctx.deferUpdate();

		await pendingRepRepository
			.deleteByMessageId(notifMsgId)
			.catch(console.error);
		await ctx.interaction.message.delete().catch(console.error);
	}
}
