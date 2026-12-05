import { ModalCommand, type ModalContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import { jobReviewRow } from "@/discord/components";
import { CUSTOM_IDS } from "@/discord/customIds";
import { jobOfferEmbed, jobVerificationEmbed } from "@/discord/embeds";

const PRIORITY_ROLES = [
	CONFIG.ROLES.RRHH,
	CONFIG.ROLES.RECRUITER,
	CONFIG.ROLES.PRIORITY_RECRUITER,
	CONFIG.ROLES.ADMIN,
	CONFIG.ROLES.MODERATOR,
];

function requiredInput(ctx: ModalContext, id: string): string {
	const value = ctx.getInputValue(id, true);
	return (Array.isArray(value) ? value.join(", ") : value).slice(0, 1024);
}

function optionalInput(ctx: ModalContext, id: string): string {
	const value = ctx.getInputValue(id, false);
	return (Array.isArray(value) ? value.join(", ") : (value ?? "")).slice(0, 1024);
}

export default class JobModal extends ModalCommand {
	override filter(ctx: ModalContext) {
		return ctx.customId === CUSTOM_IDS.jobModal;
	}

	override async run(ctx: ModalContext) {
		const title = requiredInput(ctx, "title").trim();
		const description = requiredInput(ctx, "description").trim();
		const requirements = requiredInput(ctx, "requirements").trim();
		const salary = optionalInput(ctx, "salary").trim();
		const contact = requiredInput(ctx, "contact").trim();
		if (!title || !description || !requirements || !contact) {
			return ctx.write({
				content: "❌ Faltan campos obligatorios.",
				flags: MessageFlags.Ephemeral,
			});
		}

		const runtime = getRuntime();
		const roles = ctx.member?.roles.keys ?? [];
		const isPriority = PRIORITY_ROLES.some((role) => roles.includes(role));

		if (isPriority) {
			await runtime.discord.sendMessage(CONFIG.CHANNELS.JOBS_OFFERS, {
				content: `Nueva oferta de empleo de <@${ctx.author.id}>:`,
				embeds: [
					jobOfferEmbed({
						title,
						description,
						requirements,
						salary,
						contact,
						authorName: `Publicado por: ${ctx.author.username}`,
						authorIcon: ctx.author.avatarURL(),
					}),
				],
				allowed_mentions: { users: [ctx.author.id] },
			});
			return ctx.write({
				content: "✅ Tu oferta de empleo ha sido publicada directamente.",
				flags: MessageFlags.Ephemeral,
			});
		}

		const verification = await runtime.discord.sendMessage(CONFIG.CHANNELS.JOBS_VERIFICATION, {
			embeds: [
				jobVerificationEmbed({
					title,
					description,
					requirements,
					salary,
					contact,
					authorName: ctx.author.username,
					authorIcon: ctx.author.avatarURL(),
					authorId: ctx.author.id,
				}),
			],
			components: [jobReviewRow(ctx.author.id)],
		});

		try {
			await runtime.services.jobs.createPending({
				id: verification.id,
				userId: ctx.author.id,
				title,
				description,
				requirements,
				salary: salary || null,
				contact,
			});
		} catch {
			await runtime.discord
				.editMessage(CONFIG.CHANNELS.JOBS_VERIFICATION, verification.id, {
					content: "❌ No se pudo guardar la oferta. Intentá de nuevo.",
					embeds: [],
					components: [],
				})
				.catch(() => {});
			return ctx.write({
				content: "❌ No se pudo guardar la oferta. Intentá de nuevo.",
				flags: MessageFlags.Ephemeral,
			});
		}

		return ctx.write({
			content:
				"📩 Tu oferta fue enviada al staff para revisión. Te avisaremos cuando sea aprobada.",
			flags: MessageFlags.Ephemeral,
		});
	}
}
