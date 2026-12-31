import type { UsingClient } from "seyfert";
import { PermissionFlagsBits } from "seyfert/lib/types";
import { CONFIG } from "@/config";

/** "💬┊chat-offtopic" → "chat-offtopic": así lo escribe la gente. */
export function plainName(name: string): string {
	return name.replace(/^[^\p{L}\p{N}]+/u, "") || name;
}

/** El canal donde está un hilo o un post de foro; si no es un hilo, el mismo. */
export async function mainChannelId(
	client: UsingClient,
	channelId: string,
): Promise<string> {
	const channel = await client.channels.fetch(channelId).catch(() => null);
	return channel?.isThread() ? channel.parentId : channelId;
}

const VIEW = PermissionFlagsBits.ViewChannel;
// Con cualquiera de estos permisos, el rol es de staff
const STAFF_PERMISSIONS =
	PermissionFlagsBits.Administrator |
	PermissionFlagsBits.ManageGuild |
	PermissionFlagsBits.ManageChannels |
	PermissionFlagsBits.ManageMessages |
	PermissionFlagsBits.KickMembers |
	PermissionFlagsBits.BanMembers |
	PermissionFlagsBits.ModerateMembers;
const STAFF_ROLES: ReadonlySet<string> = new Set([
	CONFIG.ROLES.ADMIN,
	CONFIG.ROLES.MODERATOR,
	CONFIG.ROLES.HELPER,
	CONFIG.ROLES.RRHH,
]);

/**
 * Devuelve una función que dice si un canal lo ve alguien con esos roles, sin
 * contar los de staff. Pingou habla en público: no puede nombrar canales
 * internos ni repetir fuera lo que se habló en ellos. Si falta información en
 * la caché, el canal cuenta como interno.
 */
export async function channelViewer(
	client: UsingClient,
	guildId: string,
	roles: readonly string[],
): Promise<(channelId: string) => Promise<boolean>> {
	const cached = (await client.cache.roles?.valuesRaw(guildId)) ?? [];
	const permissions = new Map(
		cached.map((role) => [role.id, BigInt(role.permissions)]),
	);
	// El rol @everyone tiene el mismo id que el server
	const own = roles.filter((id) => {
		const bits = permissions.get(id);
		if (id === guildId || bits === undefined) return false;
		return !STAFF_ROLES.has(id) && !(bits & STAFF_PERMISSIONS);
	});
	const base = [guildId, ...own].some(
		(id) => ((permissions.get(id) ?? 0n) & VIEW) !== 0n,
	);
	return async (channelId) => {
		const overwrites = (await client.cache.overwrites?.raw(channelId)) ?? [];
		const has = (id: string, key: "allow" | "deny") =>
			overwrites.some((o) => o.id === id && (BigInt(o[key]) & VIEW) !== 0n);
		// Mismo orden que Discord: @everyone primero y después los roles, y
		// entre roles gana el que permite
		let visible = base;
		if (has(guildId, "deny")) visible = false;
		if (has(guildId, "allow")) visible = true;
		if (own.some((id) => has(id, "deny"))) visible = false;
		if (own.some((id) => has(id, "allow"))) visible = true;
		return visible;
	};
}
