import { describe, expect, test } from "bun:test";
import { assertConfig, CONFIG } from "@/config/constants";
import { FakeClock, systemClock } from "@/core/clock";
import { getRuntime, resetRuntime, setRuntime, tryGetRuntime } from "@/core/container";
import { AppError, err, errorMessage, isErr, isOk, ok, UserFacingError } from "@/core/errors";
import { createDatabase } from "@/database/client";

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
		expect(errorMessage(new Error("down"))).toBe("down");
		expect(errorMessage("texto")).toBe("texto");
		expect(errorMessage(42)).toBe("42");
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
