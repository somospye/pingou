import {
	ActionRow,
	Button,
	Container,
	Section,
	Separator,
	TextDisplay,
} from "seyfert";
import { ButtonStyle, MessageFlags } from "seyfert/lib/types";
import type { Question } from "./questions";

export const ANSWER_PREFIX = "mini-reto";
export const TOP_ID = "mini-reto-top";

const COLORS = {
	open: 0x5865f2,
	closed: 0x4e5058,
	right: 0x57f287,
	wrong: 0xed4245,
};
const LANGUAGES: Record<Question["language"], string> = {
	python: "Python",
	javascript: "JavaScript",
	java: "Java",
	c: "C",
};

export interface Score {
	userId: string;
	hits: number;
}

export interface Results {
	/** Cuántos eligieron cada opción. */
	votes: ReadonlyMap<number, number>;
	total: number;
	hits: number;
}

const text = (...lines: Array<string | false | undefined>) =>
	new TextDisplay().setContent(lines.filter(Boolean).join("\n"));

function percent(part: number, total: number): string {
	return `${total ? Math.round((part / total) * 100) : 0} %`;
}

function hitRate({ hits, total }: Results): string {
	return `${percent(hits, total)} (${hits} de ${total})`;
}

function hitCount({ hits }: Score): string {
	return `**${hits}** ${hits === 1 ? "acierto" : "aciertos"}`;
}

function header(n: number, question: Question, detail: string) {
	return text(
		"## ¿Qué imprime esto?",
		`-# Mini reto #${n} · ${LANGUAGES[question.language]} · ${detail}`,
		`\`\`\`${question.language}\n${question.code}\n\`\`\``,
	);
}

/** El reto del día, con un botón por respuesta. */
export function openMessage(data: {
	n: number;
	question: Question;
	total: number;
	/** El reto anterior, si alguien lo respondió. */
	previous?: { wasYesterday: boolean; results: Results };
	/** Quién ganó la semana pasada. */
	weekWinner?: Score;
}) {
	const { n, question, total, previous, weekWinner } = data;
	const answered =
		total === 0
			? "Nadie respondió todavía"
			: total === 1
				? "Ya respondió **1** persona"
				: `Ya respondieron **${total}** personas`;
	const container = new Container()
		.setColor(COLORS.open)
		.addComponents(
			header(n, question, "un solo intento"),
			new ActionRow<Button>().setComponents(
				question.options.map((option, i) =>
					new Button()
						.setCustomId(`${ANSWER_PREFIX}:${n}:${i}`)
						.setLabel(option)
						.setStyle(ButtonStyle.Primary),
				),
			),
			new Separator(),
			new Section()
				.setComponents(
					text(
						answered,
						previous &&
							`-# ${previous.wasYesterday ? "Ayer" : "En el anterior"} acertó el ${hitRate(previous.results)}`,
					),
				)
				.setAccessory(
					new Button()
						.setCustomId(TOP_ID)
						.setLabel("Top de la semana")
						.setStyle(ButtonStyle.Secondary),
				),
		);
	if (weekWinner) {
		container.addComponents(
			new Separator(),
			text(
				`🔥 <@${weekWinner.userId}> ganó la semana pasada con ${hitCount(weekWinner)}`,
			),
		);
	}
	return {
		components: [container],
		flags: MessageFlags.IsComponentsV2,
		allowed_mentions: {
			parse: [],
			users: weekWinner ? [weekWinner.userId] : [],
		},
	};
}

/** Cómo queda cuando sale el siguiente: la respuesta y qué eligió la gente. */
export function closedMessage(n: number, question: Question, results: Results) {
	const { votes, total } = results;
	return {
		components: [
			new Container().setColor(COLORS.closed).addComponents(
				header(n, question, "cerrado"),
				new ActionRow<Button>().setComponents(
					question.options.map((option, i) =>
						new Button()
							.setCustomId(`${ANSWER_PREFIX}:${n}:${i}`)
							.setLabel(`${option} · ${percent(votes.get(i) ?? 0, total)}`)
							.setStyle(
								option === question.answer
									? ButtonStyle.Success
									: ButtonStyle.Secondary,
							)
							.setDisabled(true),
					),
				),
				new Separator(),
				text(
					question.why,
					total ? `-# Acertó el ${hitRate(results)}` : "-# Nadie respondió",
				),
			),
		],
		flags: MessageFlags.IsComponentsV2,
		allowed_mentions: { parse: [] },
	};
}

/** Para el canal de los mods: Pingou no da la rep, solo avisa. */
export function modNotice(winner: Score) {
	return {
		content: `<@${winner.userId}> ganó la semana de mini retos con ${hitCount(winner)}. Falta que un mod le dé la rep con \`/add-rep\`.`,
		allowed_mentions: { parse: [] },
	};
}

/** Respuesta que solo ve quien tocó el botón. */
function privateReply(color: number, ...lines: Array<string | false>) {
	return {
		components: [new Container().setColor(color).addComponents(text(...lines))],
		flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
		allowed_mentions: { parse: [] },
	};
}

export function resultReply(data: {
	question: Question;
	chosen: string;
	isNew: boolean;
	/** Racha actual, o la que tenía antes de fallar. */
	streak: number;
}) {
	const { question, chosen, isNew, streak } = data;
	const correct = chosen === question.answer;
	const output =
		question.answer === "Error" ? "da error" : `imprime \`${question.answer}\``;
	const status = correct
		? `🔥 Racha: **${streak}** ${streak === 1 ? "acierto" : "aciertos seguidos"}`
		: streak > 1
			? `🥀 Se cortó tu racha de **${streak}**`
			: "Mañana hay otro";
	return privateReply(
		correct ? COLORS.right : COLORS.wrong,
		`### ${correct ? "Correcto" : "No"}, ${output}`,
		question.why,
		status,
		!isNew && `-# Ya habías respondido \`${chosen}\`: solo hay un intento`,
	);
}

export function closedReply() {
	return privateReply(
		COLORS.closed,
		"### Este reto ya cerró",
		"Responde el último que salió en el canal.",
	);
}

export function topReply(ranking: Score[], userId: string, size = 10) {
	const line = (row: Score, i: number) =>
		`${i + 1}. <@${row.userId}> · ${hitCount(row)}`;
	const mine = ranking.findIndex((row) => row.userId === userId);
	const own = ranking[mine];
	return privateReply(
		COLORS.open,
		"### Top de la semana",
		ranking.slice(0, size).map(line).join("\n") || "Nadie acertó todavía.",
		mine >= size && !!own && `…\n${line(own, mine)}`,
		"-# El lunes se anuncia quién ganó y los mods le dan la rep. Si hay empate, gana quien respondió más rápido.",
	);
}
