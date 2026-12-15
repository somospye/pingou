import { CONFIG } from "@/config";
import type { ChannelRow } from "@/repositories/pingouRepository";
import { isLevel, type Level, nowMs, type PingouContext } from "./settings";

export function levelOf(channel: ChannelRow): Level {
	return isLevel(channel.level) ? channel.level : CONFIG.AI.DEFAULT_LEVEL;
}

/** Ajustes del canal; si todavía no existe lo crea con el nivel por defecto. */
export async function getChannel(
	ctx: PingouContext,
	channelId: string,
	name?: string,
): Promise<ChannelRow> {
	const found = await ctx.repo.findChannel(channelId);
	if (found) {
		if (name && found.name !== name) {
			await ctx.repo.updateChannel(channelId, { name });
			found.name = name;
		}
		return found;
	}
	const level = CONFIG.AI.LEVELS[CONFIG.AI.DEFAULT_LEVEL];
	return ctx.repo.createChannel(channelId, name ?? null, {
		level: CONFIG.AI.DEFAULT_LEVEL,
		threshold: level.threshold,
		cooldownMin: level.cooldownMin,
		maxPerHour: level.maxPerHour,
		// En canales de debates polémicos no se mete solo (si le hablan, responde)
		excluded: !!name && /pol[eé]mic/i.test(name),
	});
}

/** Lo que fue ajustando, para mostrarlo en /pingou aprendido. */
export async function logEvent(
	ctx: PingouContext,
	channelId: string | null,
	text: string,
): Promise<void> {
	await ctx.repo.logEvent(channelId, text, nowMs(ctx));
	ctx.logger.info({ channelId, event: text }, "pingou learning event");
}
