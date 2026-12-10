import { describe, expect, test } from "bun:test";
import {
	editDistance,
	extractLinks,
	hostAndParents,
	isShortener,
	lookalikeBrand,
	scamPhrases,
} from "@/core/security/links";

describe("links", () => {
	test("extracts urls, markdown links and bare domains", () => {
		const { urls, hosts } = extractLinks(
			"mira https://www.Bit.ly/abc, [aquí](https://discrodl.gifts/x). Visita dlcsord-egift.com.",
		);
		expect(urls).toEqual(["https://www.Bit.ly/abc", "https://discrodl.gifts/x"]);
		expect(hosts).toEqual(["bit.ly", "discrodl.gifts", "dlcsord-egift.com"]);
		expect(extractLinks("sin enlaces acá")).toEqual({ urls: [], hosts: [] });
	});

	test("parents, shorteners and edit distance", () => {
		expect(hostAndParents("a.b.evil.com")).toEqual(["a.b.evil.com", "b.evil.com", "evil.com"]);
		expect(isShortener("bit.ly")).toBe(true);
		expect(isShortener("github.com")).toBe(false);
		expect(editDistance("discord", "discrod")).toBe(1);
		expect(editDistance("github", "gihtub")).toBe(1);
	});

	test("flags lookalikes and leaves official and documentation domains alone", () => {
		const flagged: Record<string, string> = {
			"disc0rd-gift.xyz": "Discord",
			"discrodl.gifts": "Discord",
			"dlscord.com": "Discord",
			"discord.xyz": "Discord",
			"discord-nitro.gift": "Discord",
			"steamcommunlty.com": "Steam",
			"steamcommunity-login.ru": "Steam",
			"gihtub.com": "GitHub",
			"xn--discrd-7ra.com": "un dominio conocido",
		};
		for (const [host, brand] of Object.entries(flagged)) expect(lookalikeBrand(host)).toBe(brand);
		for (const host of [
			"discord.com",
			"cdn.discordapp.com",
			"discord.js.org",
			"discordjs.guide",
			"github.blog",
			"alice.github.io",
			"github-stats.dev",
			"stackoverflow.com",
		]) {
			expect(lookalikeBrand(host)).toBeNull();
		}
	});

	test("recognizes typical scam phrases in Spanish and English", () => {
		expect(scamPhrases("Steam is giving away a 50$ gift, claim here")).toEqual([
			"ofrece un regalo de Steam",
		]);
		expect(scamPhrases("free nitro for everyone")).toEqual(["ofrece Nitro gratis"]);
		expect(scamPhrases("bro te reporté por error, habla con soporte")).toEqual([
			"dice que reportó tu cuenta por error",
		]);
		expect(scamPhrases("hey, can you try my game?")).toEqual(["pide probar un juego o una app"]);
		expect(scamPhrases("airdrop gratis, conecta tu wallet")).toEqual([
			"habla de un airdrop o sorteo de cripto",
		]);
		expect(
			scamPhrases("para la entrevista de trabajo clona este repo y corre npm install"),
		).toEqual(["pide clonar un repositorio para un trabajo"]);
		expect(scamPhrases("¿cómo hago un fetch en node?")).toEqual([]);
	});
});
