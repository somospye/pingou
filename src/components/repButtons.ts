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

const ALREADY_PROCESSED = "Este punto de rep ya fue procesado.";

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

		const pending = await pendingRepRepository.findById(pendingId);
		if (!pending) return this.deny(ctx, ALREADY_PROCESSED);

		if (pending.receiverId === ctx.author.id) {
			return this.deny(ctx, "No puedes aprobar un punto de rep para ti.");
		}

		const isAdmin = ctx.member?.roles.keys.includes(CONFIG.ROLES.ADMIN);
		const reason = isAdmin ? "admin" : "ayuda";

		const result = await reputationService
			.addRepAndCheckRoles(
				ctx.client,
				{
					guildId,
					receiverId: pending.receiverId,
					giverId: ctx.author.id,
					reason,
				},
				async (tx) => {
					if (!(await pendingRepRepository.takeById(pendingId, tx))) {
						throw new RepDeniedError("Ya procesado", ALREADY_PROCESSED);
					}
				},
			)
			.catch((err) => {
				if (err instanceof RepDeniedError) return err;
				throw err;
			});
		if (result instanceof RepDeniedError) return this.deny(ctx, result.message);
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
				amount: 1,
				reason,
			})
			.catch(console.error);

		const embeds = ctx.interaction.message.embeds;

		const existingEmbed = (hasEmbed(embeds) ? embeds[0] : {}) as RawEmbed;
		const fields = (existingEmbed.fields ?? []).map((f) => {
			if (f.name !== "POSIBLES AYUDANTES") return f;
			const lines = f.value.split("\n");
			const btnIdx = Number(index);
			if (lines[btnIdx] !== undefined) {
				lines[btnIdx] =
					`~~${lines[btnIdx]}~~ ✅ Rep dado por <@${ctx.author.id}>`;
			}
			return { ...f, value: lines.join("\n") };
		});
		const updatedEmbed = { ...existingEmbed, fields };

		await ctx
			.editResponse({
				embeds: [updatedEmbed],
				components: [await this.pendingButtons(notifMsgId)],
			})
			.catch(console.error);
	}

	/**
	 * Avisa solo a quien pulsó y actualiza los botones. No toca el embed: el que
	 * trae la interacción puede ser anterior a la aprobación de otra persona.
	 */
	private async deny(
		ctx: ComponentContext<typeof this.componentType>,
		content: string,
	) {
		const buttons = await this.pendingButtons(ctx.interaction.message.id);
		await ctx.editResponse({ components: [buttons] }).catch(console.error);
		return ctx.followup({ content, flags: MessageFlags.Ephemeral });
	}

	private async pendingButtons(notifMsgId: string) {
		const remaining = await pendingRepRepository.findByMessageId(notifMsgId);
		const approveButtons = remaining
			.sort((a, b) => a.id.localeCompare(b.id))
			.map((r) => {
				const idx = r.id.replace(`${notifMsgId}-`, "");
				return new Button()
					.setCustomId(`rep-approve-${idx}`)
					.setLabel(`${Number(idx) + 1}`)
					.setStyle(ButtonStyle.Primary);
			});

		return new ActionRow<Button>().setComponents([
			...approveButtons,
			new Button()
				.setCustomId("rep-reject-all")
				.setLabel("Eliminar")
				.setStyle(ButtonStyle.Secondary),
		]);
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
