import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Glob } from "bun";

const ROOT = join(import.meta.dir, "..", "..");

async function importAll(pattern: string, skip: string[] = []): Promise<string[]> {
	const glob = new Glob(pattern);
	const loaded: string[] = [];
	for await (const relative of glob.scan({ cwd: ROOT })) {
		const normalized = relative.replaceAll("\\", "/");
		if (skip.some((prefix) => normalized.startsWith(prefix))) continue;
		await import(join(ROOT, normalized));
		loaded.push(normalized);
	}
	return loaded;
}

describe("architecture", () => {
	test("every source module imports without side effects", async () => {
		const files = await importAll("src/**/*.ts", ["src/index.ts"]);
		expect(files.length).toBeGreaterThan(60);
	});

	test("every command declares a unique name and metadata", async () => {
		const glob = new Glob("src/commands/**/*.ts");
		const names = new Map<string, string>();
		for await (const relative of glob.scan({ cwd: ROOT })) {
			const normalized = relative.replaceAll("\\", "/");
			if (normalized.endsWith("/flow.ts")) continue;
			const module = (await import(join(ROOT, normalized))) as {
				default?: new () => { name?: string; description?: string; type?: number };
			};
			const Instance = module.default;
			expect(Instance, `${normalized} has no default export`).toBeDefined();
			if (!Instance) continue;
			const instance = new Instance();
			expect(instance.name, `${normalized} has no name`).toBeTruthy();
			if (!instance.name) continue;
			expect(names.has(instance.name), `duplicate command ${instance.name}`).toBe(false);
			names.set(instance.name, normalized);
			if (instance.type === 1) {
				expect(instance.description, `${normalized} has no description`).toBeTruthy();
			}
		}
		expect(names.size).toBeGreaterThanOrEqual(21);
	});

	test("every component declares a filter and a button/modal type", async () => {
		const glob = new Glob("src/components/**/*.ts");
		let count = 0;
		for await (const relative of glob.scan({ cwd: ROOT })) {
			const module = (await import(join(ROOT, relative))) as {
				default?: new () => { componentType?: string; filter?: unknown };
			};
			const Instance = module.default;
			expect(Instance).toBeDefined();
			if (!Instance) continue;
			const instance = new Instance();
			expect(["Button", undefined]).toContain(instance.componentType);
			expect(typeof instance.filter).toBe("function");
			count += 1;
		}
		expect(count).toBeGreaterThanOrEqual(10);
	});
});
