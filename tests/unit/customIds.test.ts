import { describe, expect, test } from "bun:test";
import {
	CUSTOM_IDS,
	parseAiForgetConfirm,
	parseAiSources,
	parseCaseButton,
	parseJobButton,
	parseReport,
	parseThreadClose,
	parseThreadReport,
} from "@/discord/customIds";

describe("custom ids", () => {
	test("round-trips AI sources", () => {
		const id = CUSTOM_IDS.aiSources("abcdef12");
		expect(parseAiSources(id)).toBe("abcdef12");
		expect(parseAiSources("ai-sources:zzz")).toBeNull();
	});

	test("round-trips forget confirmation", () => {
		expect(parseAiForgetConfirm(CUSTOM_IDS.aiForgetConfirm("123456789012345678"))).toBe(
			"123456789012345678",
		);
	});

	test("parses case pagination", () => {
		expect(parseCaseButton(CUSTOM_IDS.caseNext("123456789012345678", 2))).toEqual({
			action: "next",
			userId: "123456789012345678",
			page: 2,
		});
		expect(parseCaseButton("case-prev_bad_1")).toBeNull();
	});

	test("parses job buttons", () => {
		expect(parseJobButton(CUSTOM_IDS.jobApprove("123456789012345678"))).toEqual({
			action: "approve",
			userId: "123456789012345678",
		});
	});

	test("parses reports", () => {
		expect(parseReport(CUSTOM_IDS.reportUser("123456789012345678"))).toEqual({
			kind: "user",
			first: "123456789012345678",
		});
		expect(
			parseReport(CUSTOM_IDS.reportMessage("123456789012345678", "987654321098765432")),
		).toEqual({
			kind: "msg",
			first: "123456789012345678",
			second: "987654321098765432",
		});
	});

	test("parses thread close and report", () => {
		expect(parseThreadClose(CUSTOM_IDS.threadClose("job", "123456789012345678"))).toEqual({
			confirm: false,
			kind: "job",
			authorId: "123456789012345678",
		});
		expect(
			parseThreadClose(CUSTOM_IDS.threadCloseConfirm("service", "123456789012345678")),
		).toEqual({
			confirm: true,
			kind: "service",
			authorId: "123456789012345678",
		});
		expect(parseThreadClose("thread-close:other:123")).toBeNull();
		expect(
			parseThreadReport(CUSTOM_IDS.threadReport("123456789012345678", "987654321098765432")),
		).toEqual({
			channelId: "123456789012345678",
			messageId: "987654321098765432",
		});
	});
});
