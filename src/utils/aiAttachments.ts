import type { AttachmentInfo } from "@/core/ports";

export interface LoadedAttachments {
	images: string[];
	files: Array<{ name: string; text: string }>;
	skipped: string[];
}

export interface AttachmentLimits {
	maxImageBytes: number;
	maxImages: number;
	maxTextBytes: number;
	maxTextChars: number;
	maxTotalBytes: number;
}

export const DEFAULT_ATTACHMENT_LIMITS: AttachmentLimits = {
	maxImageBytes: 5 * 1024 * 1024,
	maxImages: 4,
	maxTextBytes: 100_000,
	maxTextChars: 8_000,
	maxTotalBytes: 20 * 1024 * 1024,
};

const TEXT_EXTENSIONS =
	/\.(txt|md|log|json|ya?ml|toml|ini|env\.example|csv|xml|html?|css|s[ac]ss|js|jsx|ts|tsx|mjs|cjs|py|java|kt|c|h|cpp|hpp|cs|go|rs|rb|php|swift|sql|sh|bash|lua|dart|vue|svelte)$/i;

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Fetches attachments with per-item limits, an overall byte budget and a
 * timeout. Anything unsupported or over budget is reported in `skipped`.
 */
export async function loadAttachments(
	attachments: readonly AttachmentInfo[],
	options: { limits?: Partial<AttachmentLimits>; fetcher?: Fetcher; timeoutMs?: number } = {},
): Promise<LoadedAttachments> {
	const limits = { ...DEFAULT_ATTACHMENT_LIMITS, ...options.limits };
	const fetcher = options.fetcher ?? fetch;
	const timeoutMs = options.timeoutMs ?? 10_000;
	const result: LoadedAttachments = { images: [], files: [], skipped: [] };
	let totalBytes = 0;

	for (const attachment of attachments) {
		const type = attachment.contentType ?? "";
		try {
			if (type.startsWith("image/")) {
				if (result.images.length >= limits.maxImages || attachment.size > limits.maxImageBytes) {
					result.skipped.push(attachment.filename);
					continue;
				}
				if (totalBytes + attachment.size > limits.maxTotalBytes) {
					result.skipped.push(attachment.filename);
					continue;
				}
				const response = await fetcher(attachment.url, { signal: AbortSignal.timeout(timeoutMs) });
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const buffer = await response.arrayBuffer();
				totalBytes += buffer.byteLength;
				result.images.push(`data:${type};base64,${Buffer.from(buffer).toString("base64")}`);
				continue;
			}

			const isText =
				type.startsWith("text/") ||
				type.includes("json") ||
				TEXT_EXTENSIONS.test(attachment.filename);
			if (isText && attachment.size <= limits.maxTextBytes) {
				if (totalBytes + attachment.size > limits.maxTotalBytes) {
					result.skipped.push(attachment.filename);
					continue;
				}
				const response = await fetcher(attachment.url, { signal: AbortSignal.timeout(timeoutMs) });
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const text = (await response.text()).slice(0, limits.maxTextChars);
				totalBytes += text.length;
				result.files.push({ name: attachment.filename, text });
				continue;
			}

			result.skipped.push(attachment.filename);
		} catch {
			result.skipped.push(attachment.filename);
		}
	}

	return result;
}
