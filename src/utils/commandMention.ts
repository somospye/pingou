import type { UsingClient } from "seyfert";

const cache = new Map<string, string>();

/** Resolves a slash command mention (`</name:id>`), cached per process. */
export async function commandMention(client: UsingClient, name: string): Promise<string> {
	const cached = cache.get(name);
	if (cached) return cached;
	try {
		const commands = await client.proxy.applications(client.applicationId).commands.get();
		for (const command of commands) cache.set(command.name, `</${command.name}:${command.id}>`);
	} catch {
		// Fall back to plain text; the message still tells the user which command to run.
	}
	return cache.get(name) ?? `/${name}`;
}
