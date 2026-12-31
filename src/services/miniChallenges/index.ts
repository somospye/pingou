import type { UsingClient } from "seyfert";
import { CONFIG } from "@/config";
import {
	type MiniChallenge,
	miniChallengeRepository as repository,
} from "@/repositories/miniChallengeRepository";
import {
	closedMessage,
	closedReply,
	modNotice,
	openMessage,
	type Results,
	resultReply,
	topReply,
} from "./messages";
import { QUESTIONS, type Question } from "./questions";

const { HOUR, TIME_ZONE } = CONFIG.MINI_CHALLENGES;
const { CHAT_PROGRAMADORES: CHANNEL_ID, REP_NOTIFICATION } = CONFIG.CHANNELS;

/** Día (AAAA-MM-DD) y hora en la zona horaria del reto. */
function localTime(at: Date): { day: string; hour: number } {
	const [day = "", time = ""] = at
		.toLocaleString("sv-SE", { timeZone: TIME_ZONE })
		.split(" ");
	return { day, hour: Number.parseInt(time, 10) };
}

function addDays(day: string, days: number): string {
	const date = new Date(`${day}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() + days);
	return date.toISOString().slice(0, 10);
}

/** El lunes de la semana de ese día. */
function mondayOf(day: string): string {
	const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
	return addDays(day, -((weekday + 6) % 7));
}

function questionOf(challenge: MiniChallenge): Question | undefined {
	return QUESTIONS.find((question) => question.id === challenge.questionId);
}

/** Una al azar que no haya salido; si ya salieron todas, la más vieja. */
async function pickQuestion(): Promise<Question> {
	const used = await repository.usedQuestions();
	const fresh = QUESTIONS.filter((question) => !used.includes(question.id));
	const question =
		fresh[Math.floor(Math.random() * fresh.length)] ??
		used.flatMap((id) => QUESTIONS.find((q) => q.id === id) ?? [])[0];
	if (!question) throw new Error("no hay mini retos");
	return question;
}

/**
 * Mini reto diario: un código y un botón por respuesta. Cada persona tiene un
 * intento y los aciertos seguidos hacen racha. Cada lunes se anuncia quién
 * acertó más y se les avisa a los mods, que son los que dan la rep.
 */
class MiniChallengeService {
	private publishing = false;

	/** Publica el reto de hoy si ya es la hora y todavía no salió. */
	async publishIfDue(client: UsingClient, now = new Date()) {
		const { day, hour } = localTime(now);
		if (hour < HOUR || this.publishing) return;
		this.publishing = true;
		try {
			await this.publish(client, day);
		} finally {
			this.publishing = false;
		}
	}

	private async publish(client: UsingClient, day: string) {
		let challenge = await repository.latest();
		if (challenge?.day !== day) {
			challenge = await repository.create(day, (await pickQuestion()).id);
		}
		// Si se creó pero no se pudo enviar, sigue desde ahí
		if (challenge.messageId) return;

		const previous = await repository.before(challenge.n);
		const body = await this.render(challenge.n);
		if (!body) return;
		const message = await client.messages.write(CHANNEL_ID, body);
		await repository.setMessage(challenge.n, message.id);
		if (previous) await this.close(client, previous);

		const winner = await this.weekWinner(challenge, previous);
		if (winner) {
			await client.messages.write(REP_NOTIFICATION, modNotice(winner));
		}
	}

	/** Quién ganó la semana anterior, si este reto es el primero de otra. */
	private async weekWinner(
		challenge: MiniChallenge,
		previous: MiniChallenge | null,
	) {
		const monday = previous && mondayOf(previous.day);
		if (!monday || monday === mondayOf(challenge.day)) return undefined;
		const [winner] = await repository.ranking(monday, addDays(monday, 7));
		return winner;
	}

	private async close(client: UsingClient, challenge: MiniChallenge) {
		const question = questionOf(challenge);
		if (!challenge.messageId || !question) return;
		const results = await this.results(challenge, question);
		await client.messages
			.edit(
				challenge.messageId,
				CHANNEL_ID,
				closedMessage(challenge.n, question, results),
			)
			.catch((err) => console.error("[mini-reto] no se cerró:", err));
	}

	private async results(
		challenge: MiniChallenge,
		question: Question,
	): Promise<Results> {
		const votes = await repository.votes(challenge.n);
		const total = [...votes.values()].reduce((a, b) => a + b, 0);
		const right = question.options.indexOf(question.answer);
		return { votes, total, hits: votes.get(right) ?? 0 };
	}

	/** El mensaje del reto abierto, o null si `n` ya no es el último. */
	async render(n: number) {
		const challenge = await repository.latest();
		const question = challenge && questionOf(challenge);
		if (challenge?.n !== n || !question) return null;
		const { total } = await this.results(challenge, question);
		const previous = await repository.before(n);
		const old = previous && questionOf(previous);
		const results = old ? await this.results(previous, old) : null;
		return openMessage({
			n,
			question,
			total,
			weekWinner: await this.weekWinner(challenge, previous),
			...(previous && results?.total
				? {
						previous: {
							wasYesterday: addDays(previous.day, 1) === challenge.day,
							results,
						},
					}
				: {}),
		});
	}

	/** Anota la respuesta y arma lo que ve esa persona. */
	async answer(n: number, option: number, userId: string) {
		const challenge = await repository.latest();
		const question = challenge && questionOf(challenge);
		const chosen = question?.options[option];
		if (challenge?.n !== n || !question || chosen === undefined) {
			return { isNew: false, reply: closedReply() };
		}
		const isNew = await repository.addAnswer({
			challenge: n,
			userId,
			option,
			correct: chosen === question.answer,
		});
		// Si ya había respondido, cuenta lo que eligió la primera vez
		const first = isNew
			? option
			: ((await repository.getAnswer(n, userId))?.option ?? option);
		const answer = question.options[first] ?? chosen;
		const streak = await repository.streak(
			userId,
			answer === question.answer ? n : n - 1,
		);
		return {
			isNew,
			reply: resultReply({ question, chosen: answer, isNew, streak }),
		};
	}

	async top(userId: string, now = new Date()) {
		const monday = mondayOf(localTime(now).day);
		const ranking = await repository.ranking(monday, addDays(monday, 7));
		return topReply(ranking, userId);
	}
}

export const miniChallengeService = new MiniChallengeService();
