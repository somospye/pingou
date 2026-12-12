import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Glob } from "bun";
import { CUSTOM_IDS } from "@/discord/customIds";

const USER = "123456789012345678";
const CHANNEL = "987654321098765432";

/** The custom id each component must accept, keyed by file name. */
const COMPONENT_IDS: Record<string, string> = {
	aiForgetButton: CUSTOM_IDS.aiForgetConfirm(USER),
	aiReply: CUSTOM_IDS.aiForumReply,
	aiSourceButton: CUSTOM_IDS.aiSources("abcdef12"),
	bumpRoleButton: CUSTOM_IDS.bumpToggle,
	casePagination: CUSTOM_IDS.caseNext(USER, 2),
	deleteSuggestionButton: CUSTOM_IDS.suggestionDeleteConfirm(USER),
	deleteSuggestionModal: CUSTOM_IDS.suggestionDeleteModal,
	jobButtons: CUSTOM_IDS.jobApprove(USER),
	jobModal: CUSTOM_IDS.jobModal,
	movePostVoteButton: CUSTOM_IDS.moveVote,
	repButtons: CUSTOM_IDS.repApprove(0),
	scamAppealAnswer: CUSTOM_IDS.scamAppealAnswer(true, 7, USER, USER),
	scamAppealButton: CUSTOM_IDS.scamAppeal("123456789012345678", 7),
	scamAppealModal: CUSTOM_IDS.scamAppealModal("123456789012345678", 7),
	scamAppealReview: CUSTOM_IDS.scamAppealAccept("123456789012345678", 7, USER),
	scamSuspectButtons: CUSTOM_IDS.scamSuspectDelete(CHANNEL, USER, USER),
	reportModal: CUSTOM_IDS.reportMessage(CHANNEL, USER),
	threadCloseButton: CUSTOM_IDS.threadCloseConfirm("job", USER),
	threadReportButton: CUSTOM_IDS.threadReport(CHANNEL, USER),
};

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
	// Importing every module is slow once coverage instrumentation is on.
	test(
		"every source module imports without side effects",
		async () => {
			const files = await importAll("src/**/*.ts", ["src/index.ts"]);
			expect(files.length).toBeGreaterThan(60);
		},
		{ timeout: 30_000 },
	);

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

	test("every component routes its own custom id and ignores strangers", async () => {
		const glob = new Glob("src/components/**/*.ts");
		const seen = new Set<string>();
		for await (const relative of glob.scan({ cwd: ROOT })) {
			const normalized = relative.replaceAll("\\", "/");
			const name = normalized.slice(normalized.lastIndexOf("/") + 1).replace(".ts", "");
			const module = (await import(join(ROOT, normalized))) as {
				default?: new () => {
					componentType?: string;
					filter?: (ctx: { customId: string }) => boolean;
				};
			};
			const Instance = module.default;
			expect(Instance, `${normalized} has no default export`).toBeDefined();
			if (!Instance) continue;
			const instance = new Instance();
			expect(["Button", undefined]).toContain(instance.componentType);
			expect(typeof instance.filter, `${normalized} has no filter`).toBe("function");

			const customId = COMPONENT_IDS[name];
			expect(customId, `${name} is missing from COMPONENT_IDS`).toBeDefined();
			if (!customId || !instance.filter) continue;
			expect(instance.filter({ customId }), `${name} rejects its own id`).toBe(true);
			expect(instance.filter({ customId: "no-such-id" }), `${name} accepts a stranger`).toBe(false);
			seen.add(name);
		}
		expect(seen.size).toBeGreaterThanOrEqual(19);
	});
});
