import type { Clock, TimerHandle } from "@/core/clock";
import type { Logger } from "@/core/logger";
import type { JobType } from "@/core/types";
import type { ScheduleRow, SchedulerRepository } from "@/repositories/schedulerRepository";

export type JobHandler = (job: ScheduleRow) => Promise<void>;

export class SchedulerService {
	private readonly handlers = new Map<JobType, JobHandler>();
	private timer: TimerHandle | null = null;
	private running = false;

	constructor(
		private readonly repo: SchedulerRepository,
		private readonly clock: Clock,
		private readonly logger: Logger,
		private readonly intervalMs = 10_000,
	) {}

	register(jobType: JobType, handler: JobHandler): void {
		this.handlers.set(jobType, handler);
	}

	async schedule(
		jobType: JobType,
		userId: string,
		delayMs: number,
		payload?: Record<string, unknown>,
	): Promise<void> {
		const id = `${jobType}:${userId}`;
		const expiresAt = new Date(this.clock.now().getTime() + Math.max(0, delayMs));
		await this.repo.upsert(
			id,
			userId,
			jobType,
			expiresAt,
			payload ? JSON.stringify(payload) : null,
		);
	}

	async cancel(jobType: JobType, userId: string): Promise<void> {
		await this.repo.deleteById(`${jobType}:${userId}`);
	}

	start(): void {
		if (this.timer) return;
		this.timer = this.clock.setInterval(() => {
			void this.runDue();
		}, this.intervalMs);
		void this.runDue();
	}

	stop(): void {
		if (!this.timer) return;
		this.clock.clearInterval(this.timer);
		this.timer = null;
	}

	async runDue(): Promise<void> {
		if (this.running) return;
		this.running = true;
		try {
			const jobs = await this.repo.claimDue(this.clock.now());
			for (const job of jobs) {
				const handler = this.handlers.get(job.jobType);
				if (!handler) {
					this.logger.warn({ jobType: job.jobType }, "no handler registered for job");
					continue;
				}
				try {
					await handler(job);
				} catch (error) {
					this.logger.error({ error, jobId: job.id, jobType: job.jobType }, "scheduled job failed");
				}
			}
		} catch (error) {
			this.logger.error({ error }, "scheduler poll failed");
		} finally {
			this.running = false;
		}
	}

	/** Kept for parity with the old startup path; jobs are persisted in DB. */
	async recoverOnStartup(): Promise<void> {
		this.start();
	}
}
