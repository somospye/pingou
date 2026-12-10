import { CONFIG } from "@/config";
import type { Logger } from "@/core/logger";
import type { AttachmentInfo, DiscordApi } from "@/core/ports";
import { findSecrets, hideSecrets } from "@/core/security/secrets";
import { secretLeakDMCard, secretLeakLogCard, secretLeakNoticeCard } from "@/discord/cards";

export interface SecretFinding {
	label: string;
	masked: string;
	/** Nombre del archivo donde apareció, o null si estaba en el mensaje. */
	source: string | null;
	service?: string;
	revokeUrl?: string;
	revokeHint: string;
}

export interface SecretScan {
	findings: SecretFinding[];
	/** El texto del mensaje con las claves tapadas. */
	hiddenContent: string;
}

export type SecretNotice = "dm" | "channel" | "none";

/** Archivos de texto o código que vale la pena revisar. */
const TEXT_EXTENSIONS = new Set([
	"txt",
	"md",
	"env",
	"json",
	"jsonc",
	"yml",
	"yaml",
	"toml",
	"ini",
	"cfg",
	"conf",
	"properties",
	"xml",
	"csv",
	"log",
	"sql",
	"sh",
	"bash",
	"zsh",
	"ps1",
	"bat",
	"cmd",
	"js",
	"mjs",
	"cjs",
	"ts",
	"tsx",
	"jsx",
	"py",
	"java",
	"kt",
	"go",
	"rs",
	"rb",
	"php",
	"cs",
	"c",
	"cc",
	"cpp",
	"h",
	"hpp",
	"swift",
	"dart",
	"lua",
	"html",
	"css",
	"vue",
	"svelte",
	"tf",
	"tfvars",
	"gradle",
	"pem",
	"key",
]);
const TEXT_TYPES =
	/^(?:text\/|application\/(?:json|xml|x-yaml|yaml|javascript|x-sh|toml|x-pem-file))/;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 5;
const FETCH_TIMEOUT_MS = 5_000;
export const NOTICE_DELETE_MS = 20_000;

export function isTextAttachment(
	file: Pick<AttachmentInfo, "filename" | "contentType" | "size">,
): boolean {
	if (file.size > MAX_FILE_BYTES) return false;
	const name = file.filename.toLowerCase();
	if (name.startsWith(".env") || name === "dockerfile" || name === ".npmrc") return true;
	if (file.contentType && TEXT_TYPES.test(file.contentType)) return true;
	const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
	return TEXT_EXTENSIONS.has(extension);
}

/**
 * Busca claves expuestas en el texto de un mensaje y en sus archivos de texto
 * y avisa al autor. No guarda nada: el contenido se analiza en memoria y se
 * descarta.
 */
export class SecretGuardService {
	constructor(
		private readonly discord: DiscordApi,
		private readonly logger: Logger,
		private readonly fetchFn: typeof fetch = fetch,
	) {}

	async scan(input: {
		content: string;
		attachments: readonly AttachmentInfo[];
	}): Promise<SecretScan> {
		const matches = findSecrets(input.content);
		const findings: SecretFinding[] = matches.map((match) => ({
			label: match.kind.label,
			masked: match.masked,
			source: null,
			service: match.kind.service,
			revokeUrl: match.kind.revokeUrl,
			revokeHint: match.kind.revokeHint,
		}));

		const files = input.attachments.filter(isTextAttachment).slice(0, MAX_FILES);
		for (const file of files) {
			const text = await this.download(file.url);
			if (!text) continue;
			for (const match of findSecrets(text)) {
				findings.push({
					label: match.kind.label,
					masked: match.masked,
					source: file.filename,
					service: match.kind.service,
					revokeUrl: match.kind.revokeUrl,
					revokeHint: match.kind.revokeHint,
				});
			}
		}
		return { findings, hiddenContent: hideSecrets(input.content, matches) };
	}

	private async download(url: string): Promise<string | null> {
		try {
			const response = await this.fetchFn(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
			if (!response.ok) return null;
			const text = await response.text();
			return text.slice(0, MAX_FILE_BYTES);
		} catch (error) {
			this.logger.warn({ error }, "failed to download attachment for secret scan");
			return null;
		}
	}

	/**
	 * Avisa al autor por MD y, si tiene los MD cerrados, con un aviso en el
	 * canal que se borra solo. Deja registro en el log de moderación sin los
	 * valores.
	 */
	async report(data: {
		userId: string;
		userTag: string;
		channelId: string;
		scan: SecretScan;
	}): Promise<SecretNotice> {
		let notice: SecretNotice = "none";
		try {
			await this.discord.sendDM(data.userId, {
				...secretLeakDMCard({
					channelId: data.channelId,
					findings: data.scan.findings,
					hiddenContent: data.scan.hiddenContent,
				}),
			});
			notice = "dm";
		} catch {
			try {
				const sent = await this.discord.sendMessage(data.channelId, {
					...secretLeakNoticeCard(data.userId, data.scan.findings),
					allowed_mentions: { users: [data.userId] },
				});
				notice = "channel";
				setTimeout(() => {
					this.discord.deleteMessage(data.channelId, sent.id).catch(() => {});
				}, NOTICE_DELETE_MS).unref?.();
			} catch (error) {
				this.logger.warn({ error }, "failed to warn about exposed secrets");
			}
		}

		await this.discord
			.sendMessage(CONFIG.CHANNELS.MOD_LOG, {
				...secretLeakLogCard({
					userId: data.userId,
					userTag: data.userTag,
					channelId: data.channelId,
					findings: data.scan.findings,
					notice,
				}),
			})
			.catch((error) => this.logger.error({ error }, "failed to log exposed secrets"));
		return notice;
	}
}
