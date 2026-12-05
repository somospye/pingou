/**
 * Secret scrubbing. Runs before anything is sent to an LLM, written to the
 * conversation history, or logged. The placeholder never contains the value.
 */
const PLACEHOLDER = "[CLAVE REDACTADA]";

type Rule = { readonly name: string; readonly pattern: RegExp; readonly replace?: string };

const RULES: readonly Rule[] = [
	{
		name: "private-key",
		pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
	},
	{ name: "openai", pattern: /\b(?:sk|sk-ant|sk-proj)-[A-Za-z0-9_-]{16,}\b/g },
	{ name: "github", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
	{ name: "aws", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
	{ name: "google", pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
	{ name: "npm", pattern: /\bnpm_[A-Za-z0-9]{20,}\b/g },
	{ name: "nvidia", pattern: /\bnvapi-[A-Za-z0-9_-]{20,}\b/g },
	{ name: "stripe", pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
	{ name: "slack", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
	{
		name: "discord-token",
		pattern: /\b[MN][A-Za-z\d]{23,}\.[\w-]{6,}\.[\w-]{27,}\b/g,
	},
	{
		name: "jwt",
		pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
	},
	{
		name: "database-url",
		pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:[^\s@/]+@[^\s]+/gi,
	},
	{
		name: "bearer",
		pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi,
		replace: `Bearer ${PLACEHOLDER}`,
	},
	{
		name: "assigned-secret",
		pattern:
			/\b(api[_-]?key|secret|token|password|passwd|contrase[nñ]a|clave)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{8,}["']?/gi,
		replace: PLACEHOLDER,
	},
];

export interface RedactionResult {
	readonly text: string;
	readonly redacted: boolean;
}

export function redactSecrets(input: string): RedactionResult {
	let text = input;
	let redacted = false;
	for (const rule of RULES) {
		const next = text.replace(rule.pattern, rule.replace ?? PLACEHOLDER);
		if (next !== text) {
			redacted = true;
			text = next;
		}
	}
	if (redacted && text.includes(PLACEHOLDER)) {
		// Collapse repeated placeholders produced by overlapping rules.
		text = text.replace(/(?:\[CLAVE REDACTADA\](?:\s*)){2,}/g, `${PLACEHOLDER} `).trimEnd();
	}
	return { text, redacted };
}

export function containsSecret(input: string): boolean {
	return redactSecrets(input).redacted;
}
