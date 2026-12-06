import { describe, expect, test } from "bun:test";
import { classifyPost, isVaguePost } from "@/utils/postQuality";

describe("post quality", () => {
	test("ignores length: a short title with an error is specific", () => {
		expect(classifyPost({ title: "Error TS2339 en Next.js" })).toBe("specific");
		expect(isVaguePost({ title: "Error TS2339 en Next.js" })).toBe(false);
	});

	test("ignores length: a long text without signals is vague", () => {
		const body = "Hola, vengo a contar una historia larga ".repeat(20);
		expect(classifyPost({ title: "Ayuda", body })).toBe("vague");
	});

	test("detects generic titles", () => {
		expect(classifyPost({ title: "ayuda" })).toBe("vague");
		expect(classifyPost({ title: "No funciona" })).toBe("vague");
		expect(classifyPost({ title: "Duda" })).toBe("vague");
	});

	test("detects concrete questions", () => {
		expect(classifyPost({ title: "¿Cómo hago login con React?" })).toBe("specific");
		expect(classifyPost({ title: "¿Por qué falla mi consulta en Postgres?" })).toBe("specific");
	});

	test("asks for details when the title is ambiguous", () => {
		expect(classifyPost({ title: "Problema con el proyecto" })).toBe("vague");
		expect(classifyPost({ title: "Ayuda con React" })).toBe("vague");
	});

	test("treats a readable body as an extra signal", () => {
		expect(classifyPost({ title: "Mi proyecto", body: "Tengo una duda" })).toBe("unclear");
		expect(classifyPost({ title: "Consulta", body: "" })).toBe("vague");
	});
});
