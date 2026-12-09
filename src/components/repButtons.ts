import { ActionRow, Button, ComponentCommand, type ComponentContext } from "seyfert";
import { ButtonStyle, MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import {
	ephemeral,
	markRepHelperApproved,
	noPermissionsCard,
	type RawComponent,
	status,
} from "@/discord/cards";
import { CUSTOM_IDS } from "@/discord/customIds";

const STAFF_ROLES = [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER];

interface RawEmbed {
	fields?: Array<{ name: string; value: string; inline?: boolean }>;
	[key: string]: unknown;
}

export default class RepButtons extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return /^rep-approve-\d+$/.test(ctx.customId) || ctx.customId === CUSTOM_IDS.repRejectAll;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const roles = ctx.member?.roles.keys ?? [];
		if (!STAFF_ROLES.some((role) => roles.includes(role))) {
			return ctx.write({ ...ephemeral(noPermissionsCard()) });
		}
		if (ctx.customId === CUSTOM_IDS.repRejectAll) return this.reject(ctx);
		return this.approve(ctx);
	}

	private async reject(ctx: ComponentContext<"Button">) {
		await ctx.deferUpdate();
		const runtime = getRuntime();
		await runtime.repos.reputation.deletePendingByMessageId(ctx.message.id).catch(() => {});
		await ctx.message.delete().catch(() => {});
	}

	private async approve(ctx: ComponentContext<"Button">) {
		const index = Number.parseInt(ctx.customId.replace("rep-approve-", ""), 10);
		const notificationId = ctx.message.id;
		const pendingId = `${notificationId}-${index}`;
		const guildId = ctx.guildId;
		if (!guildId) {
			return ctx.write({
				content: "No se pudo obtener el servidor.",
				flags: MessageFlags.Ephemeral,
			});
		}

		const runtime = getRuntime();
		const pending = await runtime.repos.reputation.findPendingById(pendingId);
		if (!pending) {
			return ctx.write({ ...ephemeral(status("info", "Este punto de rep ya fue procesado")) });
		}

		await ctx.deferUpdate();
		await runtime.repos.reputation.deletePendingById(pendingId);

		const { points, addedRoles } = await runtime.services.reputation.addRep(
			guildId,
			pending.receiverId,
			pending.giverId,
			1,
			"ayuda",
		);

		const receiverName = await ctx.client.members
			.fetch(guildId, pending.receiverId)
			.then((member) => member.username)
			.catch(() => pending.receiverId);

		if (addedRoles.length > 0) {
			const roleNames = await Promise.all(
				addedRoles.map((roleId) =>
					ctx.client.roles
						.fetch(guildId, roleId)
						.then((role) => role?.name ?? roleId)
						.catch(() => roleId),
				),
			);
			await runtime.services.reputation.announceRoleUp(
				pending.originalChannelId,
				pending.receiverId,
				roleNames,
				points,
			);
		}

		await runtime.services.reputation.sendLogRep({
			giverId: pending.giverId,
			giverName: pending.giverId,
			receiverId: pending.receiverId,
			receiverName,
			points,
			newRoles: addedRoles,
		});

		const remaining = (await runtime.repos.reputation.findPendingByMessageId(notificationId)).sort(
			(a, b) => a.id.localeCompare(b.id),
		);
		const remainingButtons = remaining.map((pendingRep) => {
			const remainingIndex = pendingRep.id.slice(notificationId.length + 1);
			return new Button()
				.setCustomId(CUSTOM_IDS.repApprove(Number(remainingIndex)))
				.setLabel(`${Number(remainingIndex) + 1}`)
				.setStyle(ButtonStyle.Primary);
		});

		const row = new ActionRow<Button>().setComponents([
			...remainingButtons,
			new Button()
				.setCustomId(CUSTOM_IDS.repRejectAll)
				.setLabel("Eliminar")
				.setStyle(ButtonStyle.Secondary),
		]);

		// Avisos enviados antes de pasar a contenedores: se editan como embed.
		if (ctx.message.embeds.length > 0) {
			const existing = (ctx.message.embeds[0] ?? {}) as RawEmbed;
			const fields = (existing.fields ?? []).map((field) => {
				if (field.name !== "POSIBLES AYUDANTES") return field;
				const lines = field.value.split("\n");
				if (lines[index] !== undefined) {
					lines[index] = `~~${lines[index]}~~ ✅ Rep dado por <@${ctx.author.id}>`;
				}
				return { ...field, value: lines.join("\n") };
			});
			await ctx.editOrReply({ embeds: [{ ...existing, fields }], components: [row] });
			return;
		}

		const raw = (ctx.message.components ?? []).map((component) =>
			component.toJSON(),
		) as RawComponent[];
		await ctx.editOrReply({
			components: markRepHelperApproved(
				raw,
				index,
				ctx.author.id,
				row.toJSON() as unknown as RawComponent,
			),
			flags: MessageFlags.IsComponentsV2,
		} as Parameters<typeof ctx.editOrReply>[0]);
	}
}
