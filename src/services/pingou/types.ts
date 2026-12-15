/** Lo que la IA necesita de Discord. El adaptador de Seyfert está en `src/discord/pingouPort.ts`. */
export interface ChatPort {
	/** Envía un mensaje y devuelve su id. `pingUserId` notifica a esa persona (recordatorios). */
	send(channelId: string, text: string, replyToId?: string, pingUserId?: string): Promise<string>;
	react(channelId: string, messageId: string, emoji: string): Promise<void>;
	/** Muestra "está escribiendo...". */
	typing(channelId: string): Promise<void>;
	/** false si el bot no puede leer los mensajes que no lo mencionan (sin Message Content). */
	readonly canReadAll: boolean;
	/** Manda un archivo (código largo, por ejemplo) con un texto opcional. */
	sendFile?(channelId: string, fileName: string, content: string, text?: string): Promise<string>;
	/** Crea un hilo a partir de un mensaje y escribe ahí. Devuelve el id del mensaje. */
	createThread?(
		channelId: string,
		fromMessageId: string,
		name: string,
		text: string,
	): Promise<string>;
	createPoll?(
		channelId: string,
		question: string,
		answers: string[],
		hours: number,
	): Promise<string>;
	/** Emojis propios del server (sin dos puntos), para usarlos como :nombre:. */
	listEmojis?(channelId: string): string[];
	/** Canales con su descripción y reglas, para saber adónde mandar a alguien. */
	serverInfo?(channelId: string): Promise<string>;
	/** De qué server es cada canal (para sus emojis y canales). */
	rememberGuild?(channelId: string, guildId: string | undefined): void;
}

/** Archivo de texto adjunto (código, log, PDF ya convertido a texto). */
export interface IncomingFile {
	name: string;
	text: string;
}

export type ChannelKind = "text" | "thread" | "forum";

/** Mensaje entrante ya normalizado por el adaptador. */
export interface Incoming {
	id: string;
	channelId: string;
	channelName: string;
	guildId?: string;
	authorId: string;
	authorName: string;
	/** Con las menciones convertidas a @nombre (y los audios transcritos). */
	content: string;
	replyToId?: string;
	/** Lo mencionaron con @. */
	mentionsBot: boolean;
	/** Menciona a otra persona (entonces no le habla al bot salvo que lo nombre). */
	mentionsOthers?: boolean;
	isDM: boolean;
	createdAt: number;
	/** Imágenes adjuntas como data URL (base64), para que el modelo las vea. */
	images?: string[];
	files?: IncomingFile[];
	/** Si el canal es un hilo o un post de un foro. */
	thread?: { kind: "thread" | "forum"; parentName: string; ownerId: string | null };
}

export interface IncomingReaction {
	messageId: string;
	channelId: string;
	userId: string;
	emoji: string;
}
