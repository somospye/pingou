import { ComponentCommand, type ComponentContext } from "seyfert";
import { MessageFlags } from "seyfert/lib/types";
import { CONFIG } from "@/config";
import { getRuntime } from "@/core/container";
import {
	COLORS,
	closeCardJson,
	ephemeral,
	noPermissionsCard,
	type RawComponent,
	timestamp,
} from "@/discord/cards";
import { parseScamAppealReview } from "@/discord/customIds";

const STAFF_ROLES = [CONFIG.ROLES.ADMIN, CONFIG.ROLES.MODERATOR, CONFIG.ROLES.HELPER];

/** Botones del moderador sobre una apelación: quitar o mantener el silencio. */
export default class ScamAppealReview extends ComponentCommand {
	override componentType = "Button" as const;

	override filter(ctx: ComponentContext<"Button">) {
		return parseScamAppealReview(ctx.customId) !== null;
	}

	override async run(ctx: ComponentContext<"Button">) {
		const parsed = parseScamAppealReview(ctx.customId);
		if (!parsed) return;
		const roles = ctx.member?.roles.keys ?? [];
		if (!STAFF_ROLES.some((role) => roles.includes(role))) {
			return ctx.write({ ...ephemeral(noPermissionsCard()) });
		}

		await getRuntime().services.scamGuard.resolveAppeal(parsed);
		const line = parsed.accepted
			? `Silencio quitado por <@${ctx.author.id}> · ${timestamp()}`
			: `Silencio mantenido por <@${ctx.author.id}> · ${timestamp()}`;
		const raw = (ctx.message.components ?? []).map((c) => c.toJSON()) as unknown as RawComponent[];
		return ctx.update({
			components: closeCardJson(raw, line, parsed.accepted ? COLORS.green : COLORS.grey),
			flags: MessageFlags.IsComponentsV2,
		} as Parameters<typeof ctx.update>[0]);
	}
}
