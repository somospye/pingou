import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import DeleteSuggestionCommand, {
	suggestionPreview,
} from "@/commands/suggestions/deleteSuggestion";
import SuggestCommand from "@/commands/suggestions/suggest";
import DeleteSuggestionButton from "@/components/deleteSuggestionButton";
import DeleteSuggestionModal from "@/components/deleteSuggestionModal";
import { parseEnv } from "@/config/env";
import { FakeClock } from "@/core/clock";
import { createRuntime, type Runtime, resetRuntime, setRuntime } from "@/core/container";
import { silentLogger } from "@/core/logger";
import { CUSTOM_IDS, parseSuggestionDelete } from "@/discord/customIds";
import { cardText } from "../helpers/cards";
import { commandContext, componentContext, FakeClient, modalContext } from "../helpers/context";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { FakeDiscord } from "../helpers/fakes";

const OWNER = "mod";
const MESSAGE = "555555555555555555";
const GONE = "666666666666666666";
const text = (body: unknown) => cardText(body as { components?: unknown[] });

describe("eliminar-sugerencia", () => {
	let database: TestDatabase;
	let runtime: Runtime;
	let discord: FakeDiscord;

	beforeAll(async () => {
		database = await createTestDatabase();
		discord = new FakeDiscord();
		runtime = createRuntime({
			env: parseEnv({ NODE_ENV: "test", BOT_TOKEN: "t", POSTGRES_URL: "postgres://t" }),
			database,
			discord,
			clock: new FakeClock(new Date("2026-01-01T00:00:00Z")),
			logger: silentLogger,
		});
		setRuntime(runtime);
	});

	afterAll(async () => {
		resetRuntime();
		await database.close();
	});

	test("preview cuts long suggestions at a space", () => {
		expect(suggestionPreview("corta")).toBe("corta");
		const long = suggestionPreview(`${"palabra ".repeat(30)}final`);
		expect(long.endsWith("…")).toBe(true);
		expect(long.length).toBeLessThanOrEqual(91);
		expect(parseSuggestionDelete(CUSTOM_IDS.suggestionDeleteConfirm(MESSAGE))).toBe(MESSAGE);
		expect(parseSuggestionDelete("otra-cosa")).toBeNull();
	});

	test("/sugerir saves the suggestion so its author can delete it", async () => {
		const client = new FakeClient();
		const { ctx, calls } = commandContext(
			{ sugerencia: "Una sugerencia bastante larga" },
			{
				client: client.asClient(),
				author: { id: "author-1", username: "a", avatarURL: () => undefined },
			},
			client,
		);
		await new SuggestCommand().run(ctx as never);
		expect(text(calls.edits[0])).toContain("/eliminar-sugerencia");
		const [row] = await runtime.repos.community.findSuggestionsByUser("author-1", 5);
		expect(row?.messageId).toBe("sent");
		expect(row?.content).toBe("Una sugerencia bastante larga");
	});

	test("the command explains when there is nothing to delete", async () => {
		const { ctx, calls } = commandContext({});
		await new DeleteSuggestionCommand().run(ctx as never);
		expect(text(calls.writes[0])).toContain("No tienes sugerencias para eliminar");
	});

	test("the command opens a modal with the user's suggestions", async () => {
		await runtime.repos.community.createSuggestion({
			messageId: MESSAGE,
			channelId: "suggestions",
			userId: OWNER,
			content: "Agregar un canal de Rust",
		});
		let modal: { toJSON(): { components: unknown[] } } | null = null;
		const { ctx } = commandContext(
			{},
			{ interaction: { modal: async (value: never) => (modal = value) } },
		);
		await new DeleteSuggestionCommand().run(ctx as never);
		expect(JSON.stringify(modal?.toJSON())).toContain("Agregar un canal de Rust");
	});

	test("the modal rejects someone else's suggestion and cleans up deleted ones", async () => {
		const stranger = modalContext(
			CUSTOM_IDS.suggestionDeleteModal,
			{ [CUSTOM_IDS.suggestionSelect]: MESSAGE },
			{ author: { id: "stranger", username: "stranger" } },
		);
		await new DeleteSuggestionModal().run(stranger.ctx);
		expect(text(stranger.calls.writes[0])).toContain("No encontré esa sugerencia");

		await runtime.repos.community.createSuggestion({
			messageId: GONE,
			channelId: "suggestions",
			userId: OWNER,
			content: "Ya borrada",
		});
		const gone = modalContext(CUSTOM_IDS.suggestionDeleteModal, {
			[CUSTOM_IDS.suggestionSelect]: GONE,
		});
		await new DeleteSuggestionModal().run(gone.ctx);
		expect(text(gone.calls.writes[0])).toContain("Esa sugerencia ya no existe");
		expect(await runtime.repos.community.findSuggestion(GONE)).toBeNull();
	});

	test("the modal asks for confirmation with the full text", async () => {
		discord.discordMessages.set(MESSAGE, {
			id: MESSAGE,
			channelId: "suggestions",
			content: "",
			authorId: "bot",
			authorName: "pingou",
			attachments: [],
			url: "https://discord.com/x",
		});
		const { ctx, calls } = modalContext(CUSTOM_IDS.suggestionDeleteModal, {
			[CUSTOM_IDS.suggestionSelect]: MESSAGE,
		});
		await new DeleteSuggestionModal().run(ctx);
		const body = text(calls.writes[0]);
		expect(body).toContain("¿Eliminar esta sugerencia?");
		expect(body).toContain("> Agregar un canal de Rust");
	});

	test("the buttons cancel, refuse strangers and delete the suggestion", async () => {
		const cancel = componentContext(CUSTOM_IDS.suggestionDeleteCancel);
		await new DeleteSuggestionButton().run(cancel.ctx);
		expect(text(cancel.calls.updates[0])).toContain("Cancelado");

		const stranger = componentContext(CUSTOM_IDS.suggestionDeleteConfirm(MESSAGE), {
			author: { id: "stranger", username: "stranger" },
		});
		await new DeleteSuggestionButton().run(stranger.ctx);
		expect(text(stranger.calls.updates[0])).toContain("No encontré esa sugerencia");

		const confirm = componentContext(CUSTOM_IDS.suggestionDeleteConfirm(MESSAGE));
		await new DeleteSuggestionButton().run(confirm.ctx);
		expect(text(confirm.calls.updates[0])).toContain("Sugerencia eliminada");
		expect(await runtime.repos.community.findSuggestion(MESSAGE)).toBeNull();
	});

	test("deleting a message that no longer exists still clears the row", async () => {
		await runtime.repos.community.createSuggestion({
			messageId: GONE,
			channelId: "suggestions",
			userId: OWNER,
			content: "otra",
		});
		const original = discord.deleteMessage;
		discord.deleteMessage = async () => {
			throw new Error("Unknown Message");
		};
		const { ctx, calls } = componentContext(CUSTOM_IDS.suggestionDeleteConfirm(GONE));
		await new DeleteSuggestionButton().run(ctx);
		discord.deleteMessage = original;
		expect(text(calls.updates[0])).toContain("ya no existía");
		expect(await runtime.repos.community.findSuggestion(GONE)).toBeNull();
	});
});
