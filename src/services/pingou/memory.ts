import {
	type NoteKind,
	pingouRepository,
} from "@/repositories/pingouRepository";

const MAX_NOTES: Record<NoteKind, number> = { user: 8, self: 10, server: 50 };

/**
 * Notas que no sirven para nada después: que alguien preguntó algo o tuvo un
 * error puntual. Lo que vale es lo que la persona cuenta de sí misma.
 */
export const TRIVIAL_NOTE =
	/(?<!\p{L})(pregunt(ó|o|a|ando|aba|aron)|consult(ó|a|ando)|quer[ií]a saber|quiere saber|pidi[oó] ayuda|tuvo (un |una )?(error|problema|duda)|tiene (un |una )?(error|problema|duda))(?!\p{L})/iu;

function normalize(text: string): string {
	return text
		.toLowerCase()
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

/**
 * Guarda una nota y devuelve su id. Si es igual a una que ya tiene, no suma;
 * si `replaceId` es una de las suyas, la reemplaza. Se quedan las MAX_NOTES
 * más nuevas.
 */
export async function addNote(
	kind: NoteKind,
	text: string,
	owner: { id: string; name: string },
	options: { isPrivate?: boolean; replaceId?: number } = {},
): Promise<number> {
	const existing =
		kind === "user"
			? await pingouRepository.userNotes(owner.id, true)
			: await pingouRepository.notesOfKind(kind);
	const same = existing.find((n) => normalize(n.text) === normalize(text));
	if (same) return same.id;

	const id = await pingouRepository.insertNote({
		kind,
		userId: owner.id,
		userName: owner.name,
		text: text.slice(0, 300),
		isPrivate: options.isPrivate ?? false,
		createdAt: new Date(),
	});
	const kept = existing.filter((note) => note.id !== options.replaceId);
	const extra = kept.slice(0, Math.max(0, kept.length + 1 - MAX_NOTES[kind]));
	await pingouRepository.deleteNotes(
		[...existing.filter((note) => note.id === options.replaceId), ...extra].map(
			(note) => note.id,
		),
	);
	return id;
}
