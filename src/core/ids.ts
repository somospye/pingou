import { randomUUID } from "node:crypto";

const SNOWFLAKE = /^\d{17,20}$/;

export function isSnowflake(value: unknown): value is string {
	return typeof value === "string" && SNOWFLAKE.test(value);
}

export function assertSnowflake(value: string, label = "snowflake"): void {
	if (!isSnowflake(value)) throw new Error(`Invalid ${label}: ${value}`);
}

export function newId(): string {
	return randomUUID();
}

export function shortId(length = 8): string {
	return randomUUID().replaceAll("-", "").slice(0, length);
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
	if (size <= 0) throw new Error("chunk size must be positive");
	const result: T[][] = [];
	for (let index = 0; index < items.length; index += size) {
		result.push(items.slice(index, index + size));
	}
	return result;
}
