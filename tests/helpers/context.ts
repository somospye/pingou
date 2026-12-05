import type { CommandContext, ComponentContext, ModalContext, UsingClient } from "seyfert";
import { CONFIG } from "@/config/constants";

export interface CallLog {
	writes: Array<Record<string, unknown>>;
	edits: Array<Record<string, unknown>>;
	updates: Array<Record<string, unknown>>;
	defers: Array<boolean | undefined>;
	followups: Array<Record<string, unknown>>;
}

export interface FakeClientOptions {
	memberRoles?: string[];
	thread?: boolean;
	forum?: boolean;
	threadName?: string;
	messageContent?: string;
	messageAuthorId?: string;
}

export class FakeClient {
	readonly calls = {
		ban: [] as unknown[],
		kick: [] as unknown[],
		timeout: [] as unknown[],
		editMember: [] as unknown[],
		addRole: [] as unknown[],
		removeRole: [] as unknown[],
		messages: [] as unknown[],
	};
	readonly applicationId = "app";
	readonly gateway = { latency: 12 };
	readonly me = { id: "bot", avatarURL: () => undefined };
	readonly users;
	readonly channels;
	readonly members;
	readonly roles;
	readonly messages;
	readonly guilds;
	readonly reactions = {
		add: async (...args: unknown[]) => {
			this.calls.messages.push({ kind: "reaction", args });
		},
	};
	readonly invites = {
		delete: async (code: string) => ({ code }),
		guilds: { list: async () => [] as Array<{ code: string }> },
	};
	readonly proxy = {
		applications: () => ({ commands: { get: async () => [{ id: "1", name: "olvidar" }] } }),
	};

	constructor(private readonly options: FakeClientOptions = {}) {
		this.users = {
			fetch: async (id: string) => ({ id, username: `user-${id}`, avatarURL: () => undefined }),
			write: async (userId: string, body: unknown) => {
				this.calls.messages.push({ kind: "dm", userId, body });
				return { id: "dm" };
			},
		};
		this.channels = {
			fetch: async (id: string) => ({
				id,
				name: this.options.threadName ?? `channel-${id}`,
				parentId: "parent",
				ownerId: "owner",
				isThread: () => this.options.thread ?? true,
				isForum: () => this.options.forum ?? false,
			}),
			edit: async () => {},
			delete: async () => {},
			thread: async () => ({ id: "new-thread" }),
			typing: async () => {},
		};
		this.members = {
			fetch: async (guildId: string, id: string) => ({
				id,
				guildId,
				username: `user-${id}`,
				displayName: `user-${id}`,
				roles: { keys: this.options.memberRoles ?? [] },
				avatarURL: () => undefined,
			}),
			ban: async (...args: unknown[]) => {
				this.calls.ban.push(args);
			},
			kick: async (...args: unknown[]) => {
				this.calls.kick.push(args);
			},
			timeout: async (...args: unknown[]) => {
				this.calls.timeout.push(args);
			},
			edit: async (...args: unknown[]) => {
				this.calls.editMember.push(args);
			},
			addRole: async (...args: unknown[]) => {
				this.calls.addRole.push(args);
			},
			removeRole: async (...args: unknown[]) => {
				this.calls.removeRole.push(args);
			},
		};
		this.roles = {
			fetch: async (_guildId: string, id: string) => ({ id, name: `role-${id}` }),
			create: async () => ({ id: "created-role" }),
			list: async () => [],
		};
		this.messages = {
			write: async (channelId: string, body: unknown) => {
				this.calls.messages.push({ kind: "send", channelId, body });
				return { id: "sent", channelId, react: async () => {} };
			},
			edit: async (...args: unknown[]) => {
				this.calls.messages.push({ kind: "edit", args });
				return { id: "edited" };
			},
			delete: async (...args: unknown[]) => {
				this.calls.messages.push({ kind: "delete", args });
			},
			fetch: async () => ({
				id: "message",
				channelId: "channel",
				guildId: "guild",
				content: this.options.messageContent ?? "contenido",
				author: { id: this.options.messageAuthorId ?? "author", username: "author", bot: false },
				attachments: [],
				embeds: [],
				reactions: [],
				url: "https://discord.com/x",
				edit: async () => {},
				delete: async () => {},
			}),
			list: async () => [],
			thread: async () => ({ id: "thread" }),
		};
		this.guilds = {
			fetch: async (id: string) => ({ id, name: "guild", vanityUrlCode: undefined }),
			list: async () => [],
		};
	}

	asClient(): UsingClient {
		return this as unknown as UsingClient;
	}
}

export interface FakeContextResult<T> {
	ctx: T;
	calls: CallLog;
}

export function commandContext(
	options: Record<string, unknown>,
	overrides: Record<string, unknown> = {},
	client = new FakeClient(),
): FakeContextResult<CommandContext> {
	const calls: CallLog = { writes: [], edits: [], updates: [], defers: [], followups: [] };
	const ctx = {
		client,
		options,
		author: { id: "mod", username: "mod", avatarURL: () => undefined },
		authorId: "mod",
		guildId: "guild",
		channelId: "channel",
		member: { roles: { keys: [CONFIG.ROLES.ADMIN] } },
		interaction: { modal: async () => {} },
		write: async (body: Record<string, unknown>) => {
			calls.writes.push(body);
		},
		editOrReply: async (body: Record<string, unknown>) => {
			calls.edits.push(body);
		},
		editResponse: async (body: Record<string, unknown>) => {
			calls.edits.push(body);
		},
		deferReply: async (ephemeral?: boolean) => {
			calls.defers.push(ephemeral);
		},
		followup: async (body: Record<string, unknown>) => {
			calls.followups.push(body);
		},
		modal: async () => {},
		...overrides,
	};
	return { ctx: ctx as unknown as CommandContext, calls };
}

export function componentContext(
	customId: string,
	overrides: Record<string, unknown> = {},
	client = new FakeClient(),
): FakeContextResult<ComponentContext<"Button">> {
	const calls: CallLog = { writes: [], edits: [], updates: [], defers: [], followups: [] };
	const message = {
		id: "notif",
		embeds: [],
		edit: async () => {},
		delete: async () => {},
	};
	const ctx = {
		client,
		customId,
		author: { id: "mod", username: "mod" },
		guildId: "guild",
		channelId: "channel",
		member: { roles: { keys: [CONFIG.ROLES.MODERATOR] } },
		message,
		interaction: { message: { id: "notif", embeds: [] } },
		write: async (body: Record<string, unknown>) => {
			calls.writes.push(body);
		},
		editOrReply: async (body: Record<string, unknown>) => {
			calls.edits.push(body);
		},
		update: async (body: Record<string, unknown>) => {
			calls.updates.push(body);
		},
		deferUpdate: async () => {
			calls.defers.push(true);
		},
		deferReply: async (ephemeral?: boolean) => {
			calls.defers.push(ephemeral);
		},
		followup: async (body: Record<string, unknown>) => {
			calls.followups.push(body);
		},
		...overrides,
	};
	return { ctx: ctx as unknown as ComponentContext<"Button">, calls };
}

export function modalContext(
	customId: string,
	inputs: Record<string, string>,
	overrides: Record<string, unknown> = {},
	client = new FakeClient(),
): FakeContextResult<ModalContext> {
	const calls: CallLog = { writes: [], edits: [], updates: [], defers: [], followups: [] };
	const ctx = {
		client,
		customId,
		author: { id: "mod", username: "mod", avatarURL: () => undefined },
		guildId: "guild",
		channelId: "channel",
		member: { roles: { keys: [CONFIG.ROLES.ADMIN] } },
		getInputValue: (id: string) => inputs[id],
		write: async (body: Record<string, unknown>) => {
			calls.writes.push(body);
		},
		editOrReply: async (body: Record<string, unknown>) => {
			calls.edits.push(body);
		},
		...overrides,
	};
	return { ctx: ctx as unknown as ModalContext, calls };
}
