export type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
export const isOk = <T, E>(result: Result<T, E>): result is { ok: true; value: T } => result.ok;
export const isErr = <T, E>(result: Result<T, E>): result is { ok: false; error: E } => !result.ok;

export class AppError extends Error {
	override name = "AppError";
	readonly code: string;

	constructor(message: string, code = "APP_ERROR", options?: { cause?: unknown }) {
		super(message, { cause: options?.cause });
		this.code = code;
	}
}

export class UserFacingError extends AppError {
	override name = "UserFacingError";
	constructor(message: string, code = "USER_ERROR", options?: { cause?: unknown }) {
		super(message, code, options);
	}
}

export class ProviderError extends AppError {
	override name = "ProviderError";
	readonly status: number | undefined;
	readonly retryable: boolean;

	constructor(
		message: string,
		options: { status?: number; retryable?: boolean; cause?: unknown } = {},
	) {
		super(message, "PROVIDER_ERROR", { cause: options.cause });
		this.status = options.status;
		this.retryable = options.retryable ?? false;
	}
}

export function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "string") return error;
	try {
		return JSON.stringify(error);
	} catch {
		return "Unknown error";
	}
}

export function isRateLimit(error: unknown): boolean {
	if (error instanceof ProviderError) return error.status === 429;
	if (typeof error === "object" && error !== null && "status" in error) {
		return (error as { status?: unknown }).status === 429;
	}
	return /rate limit|quota/i.test(errorMessage(error));
}
