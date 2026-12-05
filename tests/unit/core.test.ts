import { describe, expect, test } from "bun:test";
import { assertConfig, CONFIG } from "@/config/constants";
import { FakeClock, systemClock } from "@/core/clock";
import { getRuntime, resetRuntime, setRuntime, tryGetRuntime } from "@/core/container";
import {
	AppError,
	err,
	errorMessage,
	isErr,
	isOk,
	isRateLimit,
	ok,
	ProviderError,
	UserFacingError,
} from "@/core/errors";
import { createDatabase } from "@/database/client";
import { startTyping } from "@/utils/aiReply";

describe("errors", () => {
	test("result helpers", () => {
		const success = ok(1);
		const failure = err("bad");
		expect(isOk(success)).toBe(true);
		expect(isErr(success)).toBe(false);
		expect(isOk(failure)).toBe(false);
		expect(isErr(failure)).toBe(true);
	});

	test("typed errors", () => {
		const app = new AppError("boom", "X", { cause: new Error("root") });
		expect(app.code).toBe("X");
		expect(app.cause).toBeInstanceOf(Error);
		expect(new UserFacingError("hola").name).toBe("UserFacingError");
		const provider = new ProviderError("down", { status: 429, retryable: true });
		expect(provider.status).toBe(429);
		expect(provider.retryable).toBe(true);
		expect(errorMessage(provider)).toBe("down");
		expect(errorMessage(42)).toBe("42");
		expect(isRateLimit(provider)).toBe(true);
		expect(isRateLimit({ status: 429 })).toBe(true);
		expect(isRateLimit(new Error("rate limit"))).toBe(true);
		expect(isRateLimit(new Error("nope"))).toBe(false);
	});
});

describe("clock", () => {
	test("fake clock clears timers and intervals", () => {
		const clock = new FakeClock();
		let fired = 0;
		const timeout = clock.setTimeout(() => {
			fired += 1;
		}, 100);
		const interval = clock.setInterval(() => {
			fired += 1;
		}, 100);
		clock.clearTimeout(timeout);
		clock.clearInterval(interval);
		clock.advance(1000);
		expect(fired).toBe(0);
		expect(clock.now().toISOString()).toBe("2026-01-01T00:00:01.000Z");
	});

	test("system clock reports now", () => {
		expect(systemClock.now().getTime()).toBeGreaterThan(0);
	});
});

describe("container", () => {
	test("fails before initialization and resets", () => {
		resetRuntime();
		expect(tryGetRuntime()).toBeNull();
		expect(() => getRuntime()).toThrow("Runtime has not been initialized");
		const fake = { marker: true } as never;
		setRuntime(fake);
		expect(getRuntime()).toBe(fake);
		resetRuntime();
	});
});

describe("config validation", () => {
	test("rejects an invalid config", () => {
		const invalid = {
			...CONFIG,
			GUILD_ID: "nope",
		};
		expect(() => assertConfig(invalid as never)).toThrow("Invalid CONFIG values");
	});
});

describe("database client", () => {
	test("creates a pool without connecting", async () => {
		const handle = createDatabase("postgres://user:pass@127.0.0.1:1/db");
		expect(handle.pool.options.max).toBe(10);
		await handle.close();
	});
});

describe("typing indicator", () => {
	test("sends and stops", async () => {
		let calls = 0;
		const stop = startTyping(
			{
				channels: {
					typing: async () => {
						calls += 1;
					},
				},
			},
			"channel",
		);
		await stop();
		expect(calls).toBe(1);
	});
});
