import type { UsingClient } from "seyfert";

export async function displayUser(
	client: UsingClient,
	userId: string,
): Promise<{ id: string; tag: string; avatar?: string }> {
	const user = await client.users.fetch(userId).catch(() => null);
	if (!user) return { id: userId, tag: "Usuario Desconocido" };
	return { id: user.id, tag: user.username, avatar: user.avatarURL() };
}
