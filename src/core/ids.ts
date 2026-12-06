import { randomUUID } from "node:crypto";

const SNOWFLAKE = /^\d{17,20}$/;

export function isSnowflake(value: unknown): value is string {
	return typeof value === "string" && SNOWFLAKE.test(value);
}

export function newId(): string {
	return randomUUID();
}

export function shortId(length = 8): string {
	return randomUUID().replaceAll("-", "").slice(0, length);
}
