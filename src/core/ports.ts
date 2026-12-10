export interface MemberInfo {
	id: string;
	username: string;
	displayName: string;
	roles: string[];
	avatarUrl?: string;
}

export interface InviteInfo {
	code: string;
	uses: number;
	inviterId?: string;
	maxUses?: number;
	maxAge?: number;
	createdAt?: Date;
}

export interface ChannelInfo {
	id: string;
	name: string;
	parentId?: string;
	ownerId?: string;
	isThread: boolean;
	isForum: boolean;
	nsfw?: boolean;
}

export interface AttachmentInfo {
	url: string;
	filename: string;
	contentType?: string;
	size: number;
}

export interface MessageInfo {
	id: string;
	channelId: string;
	guildId?: string;
	content: string;
	authorId: string;
	authorName: string;
	attachments: AttachmentInfo[];
	url: string;
	authorAvatar?: string;
	authorBot?: boolean;
	createdAt?: Date;
	/** Mensaje al que responde, si es una respuesta. */
	reference?: { authorName: string; content: string } | null;
}

export type WritePayload = Record<string, unknown>;

/**
 * Narrow Discord surface used by services. The Seyfert adapter lives in
 * `src/discord/api.ts`; tests use a fake implementation.
 */
export interface DiscordApi {
	sendMessage(channelId: string, payload: WritePayload): Promise<{ id: string }>;
	editMessage(channelId: string, messageId: string, payload: WritePayload): Promise<void>;
	deleteMessage(channelId: string, messageId: string): Promise<void>;
	sendDM(userId: string, payload: WritePayload): Promise<void>;
	fetchMember(guildId: string, userId: string): Promise<MemberInfo | null>;
	addRole(guildId: string, userId: string, roleId: string): Promise<void>;
	removeRole(guildId: string, userId: string, roleId: string): Promise<void>;
	setVoiceMute(guildId: string, userId: string, muted: boolean, reason?: string): Promise<void>;
	/** Aísla al miembro `durationMs` milisegundos, o quita el aislamiento con null. */
	timeoutMember(
		guildId: string,
		userId: string,
		durationMs: number | null,
		reason?: string,
	): Promise<void>;
	fetchGuildName(guildId: string): Promise<string>;
	listInvites(guildId: string): Promise<InviteInfo[]>;
	createForumPost(forumId: string, name: string, payload: WritePayload): Promise<{ id: string }>;
	deleteChannel(channelId: string, reason?: string): Promise<void>;
	listRoles(guildId: string): Promise<Array<{ id: string; name: string }>>;
	createRole(guildId: string, name: string, reason?: string): Promise<{ id: string }>;
	fetchChannel(channelId: string): Promise<ChannelInfo | null>;
	/** `fresh` ignora la caché (por ejemplo, para leer las reacciones actuales). */
	fetchMessage(channelId: string, messageId: string, fresh?: boolean): Promise<MessageInfo | null>;
	/** Quiénes reaccionaron con `emoji` (hasta 100). */
	fetchReactionUsers(
		channelId: string,
		messageId: string,
		emoji: string,
	): Promise<Array<{ id: string; bot: boolean }>>;
}
