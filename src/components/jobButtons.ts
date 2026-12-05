import { ComponentCommand, type ComponentContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { parseJobButton } from "@/discord/customIds";
import {
	jobApprovedEmbed,
	jobOfferEmbed,
	jobRejectedEmbed,
	noPermissionsEmbed,
} from "@/discord/embeds";
import { displayUser } from "@/discord/users";

const STAFF_ROLES = [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER];

export default class JobButtons extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return parseJobButton(ctx.customId) !== null;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const parsed = parseJobButton(ctx.customId);
		if (!parsed) return;
		const roles = ctx.member?.roles.keys ?? [];
		if (!STAFF_ROLES.some((role) => roles.includes(role))) {
			return ctx.write({ embeds: [noPermissionsEmbed()], flags: MessageFlags.Ephemeral });
		}

		const runtime = getRuntime();
		const jobId = ctx.message.id;
		const pending = await runtime.services.jobs.getPending(jobId);
		if (!pending || pending.userId !== parsed.userId) {
			return ctx.editOrReply({
				content: "❌ No se encontró la información de esta oferta.",
				embeds: [],
				components: [],
			});
		}

		await ctx.deferUpdate();
		const user = await displayUser(ctx.client, pending.userId);
		const guildId = ctx.guildId ?? CONFIG.GUILD_ID;

		if (parsed.action === "approve") {
			await runtime.discord.sendMessage(CONFIG.CHANNELS.JOBS_OFFERS, {
				content: "Nueva oferta de empleo!",
				embeds: [
					jobOfferEmbed({
						title: pending.title,
						description: pending.description,
						requirements: pending.requirements,
						salary: pending.salary,
						contact: pending.contact,
						authorName: `Publicada por ${user.tag}`,
						authorIcon: user.avatar,
					}),
				],
			});
			const points = await runtime.services.jobs.addJobReputation(pending.userId);
			const promoted = await runtime.services.jobs.checkAndAssignPriorityRole(
				guildId,
				pending.userId,
			);
			await runtime.services.jobs.deletePending(jobId);
			await ctx.editOrReply({
				embeds: [jobApprovedEmbed(pending.userId, points, promoted)],
				components: [],
			});
			await this.notify(
				pending.userId,
				`🎉 Tu oferta de empleo **${pending.title}** ha sido aprobada y publicada en <#${CONFIG.CHANNELS.JOBS_OFFERS}>.`,
			);
			return;
		}

		await runtime.services.jobs.deletePending(jobId);
		await ctx.editOrReply({ embeds: [jobRejectedEmbed(pending.userId)], components: [] });
		await this.notify(
			pending.userId,
			`⚠️ Tu oferta de empleo **${pending.title}** ha sido rechazada por el staff. Asegúrate de seguir las normas del canal.`,
		);
	}

	private async notify(userId: string, message: string): Promise<void> {
		const { discord } = getRuntime();
		try {
			await discord.sendDM(userId, { content: message });
		} catch {
			await discord
				.sendMessage(CONFIG.CHANNELS.CHAT_GENERAL, {
					content: `<@${userId}> ${message} (Te envié esto por aquí porque tienes los MD bloqueados)`,
					allowed_mentions: { parse: [] },
				})
				.catch(() => {});
		}
	}
}
