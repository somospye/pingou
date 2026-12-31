/** Archivo de texto adjunto (código, log, PDF ya convertido a texto). */
export interface IncomingFile {
	name: string;
	text: string;
}

/** Mensaje que menciona a Pingou o le responde, ya normalizado. */
export interface Incoming {
	id: string;
	channelId: string;
	channelName: string;
	authorId: string;
	authorName: string;
	/** Roles de quien escribe, para no nombrarle canales que no ve. */
	authorRoles: readonly string[];
	/** Con las menciones como @nombre y los audios transcritos. */
	content: string;
	/** El mensaje al que responde. */
	replyTo?: {
		id: string;
		authorName: string;
		fromBot: boolean;
		/** null si Discord no lo entrega (mensajes ajenos, sin el intent). */
		content: string | null;
	};
	isDm: boolean;
	/** DM o canal que no ven los miembros normales. */
	isPrivate: boolean;
	createdAt: Date;
	/** Imágenes adjuntas como data URL (base64), para que el modelo las vea. */
	images: string[];
	files: IncomingFile[];
	/** Si el canal es un hilo o un post de un foro. */
	thread?: { isForum: boolean; parentName: string };
}

/** Lo que la IA hace en Discord. La versión real está en `port.ts`. */
export interface ChatPort {
	/** Envía un mensaje y devuelve su id. */
	send(
		channelId: string,
		text: string,
		options?: {
			replyTo?: string;
			/** Le avisa a la persona a la que responde. */
			pingReply?: boolean;
			/** Menciona a alguien al principio (recordatorios). */
			mention?: string;
			file?: { name: string; content: string };
		},
	): Promise<string>;
	/** `emoji`: el nombre de uno del server o un emoji normal. */
	react(channelId: string, messageId: string, emoji: string): Promise<void>;
	/** Muestra "está escribiendo...". */
	typing(channelId: string): Promise<void>;
	/** Crea un hilo desde un mensaje y escribe ahí. Devuelve los dos ids. */
	createThread(
		channelId: string,
		fromMessageId: string,
		name: string,
		text: string,
	): Promise<{ threadId: string; messageId: string }>;
	createPoll(
		channelId: string,
		question: string,
		answers: string[],
		hours: number,
	): Promise<string>;
	/** Nombres de los emojis propios del server. */
	listEmojis(channelId: string): Promise<string[]>;
	/** Canales que ve alguien con esos roles, con su descripción. */
	serverInfo(channelId: string, roles: readonly string[]): Promise<string>;
}
