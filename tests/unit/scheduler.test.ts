import { describe, expect, test } from "bun:test";
import { FakeClock } from "@/core/clock";
import { silentLogger } from "@/core/logger";
import type { ScheduleRow, SchedulerRepository } from "@/repositories/schedulerRepository";
import { SchedulerService } from "@/services/schedulerService";

class FakeSchedulerRepository {
	rows: ScheduleRow[] = [];
	async upsert(
		id: string,
		userId: string,
		jobType: ScheduleRow["jobType"],
		expiresAt: Date,
		payload?: string | null,
	): Promise<void> {
		this.rows.push({ id, userId, jobType, expiresAt, payload: payload ?? null });
	}
	async deleteById(id: string): Promise<void> {
		this.rows = this.rows.filter((row) => row.id !== id);
	}
	async claimDue(now: Date, limit = 25): Promise<ScheduleRow[]> {
		const due = this.rows.filter((row) => row.expiresAt <= now).slice(0, limit);
		this.rows = this.rows.filter((row) => !due.includes(row));
		return due;
	}
	async findByUserAndType(): Promise<ScheduleRow[]> {
		return [];
	}
	async findAll(): Promise<ScheduleRow[]> {
		return this.rows;
	}
}

describe("scheduler", () => {
	test("claims due jobs and calls the handler", async () => {
		const clock = new FakeClock(new Date("2026-01-01T00:00:00Z"));
		const repo = new FakeSchedulerRepository();
		const service = new SchedulerService(
			repo as unknown as SchedulerRepository,
			clock,
			silentLogger,
		);
		const seen: string[] = [];
		service.register("bump_reminder", async (job) => {
			seen.push(job.userId);
		});

		await service.schedule("bump_reminder", "123", 1000);
		await service.runDue();
		expect(seen).toEqual([]);

		clock.advance(1000);
		await service.runDue();
		expect(seen).toEqual(["123"]);
		expect(await service.runDue()).toBeUndefined();
	});

	test("survives handler failures", async () => {
		const clock = new FakeClock();
		const repo = new FakeSchedulerRepository();
		const service = new SchedulerService(
			repo as unknown as SchedulerRepository,
			clock,
			silentLogger,
		);
		service.register("bump_reminder", async () => {
			throw new Error("boom");
		});
		await service.schedule("bump_reminder", "1", 0);
		await expect(service.runDue()).resolves.toBeUndefined();
	});

	test("start/stop do not leak timers", () => {
		const clock = new FakeClock();
		const repo = new FakeSchedulerRepository();
		const service = new SchedulerService(
			repo as unknown as SchedulerRepository,
			clock,
			silentLogger,
		);
		service.start();
		service.start();
		service.stop();
		service.stop();
	});
});
