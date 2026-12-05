import fs from "node:fs/promises";
import os from "node:os";

export interface SystemStats {
	cpu: {
		manufacturer: string;
		brand: string;
		cores: number;
		physicalCores: number;
		speed: number;
		load: number;
	};
	mem: { total: number; used: number; free: number; usedPercent: number };
	os: { platform: string; distro: string; release: string; uptime: number };
	disk: Array<{
		fs: string;
		type: string;
		size: number;
		used: number;
		available: number;
		use: number;
		mount: string;
	}>;
}

export async function getSystemStats(): Promise<SystemStats> {
	const cpus = os.cpus();
	const totalMem = os.totalmem();
	const freeMem = os.freemem();
	const usedMem = totalMem - freeMem;

	let manufacturer = "Unknown";
	let brand = "Unknown";
	let speed = 0;
	let totalIdle = 0;
	let totalTick = 0;

	for (const core of cpus) {
		if (!brand || brand === "Unknown") {
			brand = core.model;
			manufacturer = core.model.split(" ")[0] ?? "Unknown";
			speed = core.speed / 1000;
		}
		for (const type of Object.keys(core.times) as Array<keyof typeof core.times>) {
			totalTick += core.times[type];
		}
		totalIdle += core.times.idle;
	}

	const disk: SystemStats["disk"] = [];
	try {
		const stat = await fs.statfs("/");
		const size = stat.blocks * stat.bsize;
		const available = stat.bavail * stat.bsize;
		const used = size - available;
		disk.push({
			fs: "/",
			type: "local",
			size,
			used,
			available,
			use: size > 0 ? (used / size) * 100 : 0,
			mount: "/",
		});
	} catch {
		// Non-POSIX filesystems may not support statfs.
	}

	return {
		cpu: {
			manufacturer,
			brand,
			cores: cpus.length,
			physicalCores: cpus.length,
			speed,
			load: totalTick > 0 ? ((totalTick - totalIdle) / totalTick) * 100 : 0,
		},
		mem: {
			total: totalMem,
			used: usedMem,
			free: freeMem,
			usedPercent: totalMem > 0 ? (usedMem / totalMem) * 100 : 0,
		},
		os: {
			platform: os.platform(),
			distro: os.type(),
			release: os.release(),
			uptime: os.uptime(),
		},
		disk,
	};
}

export function formatBytes(bytes: number): string {
	const units = ["B", "KB", "MB", "GB", "TB"];
	let index = 0;
	let size = bytes;
	while (size >= 1024 && index < units.length - 1) {
		size /= 1024;
		index += 1;
	}
	return `${size.toFixed(2)} ${units[index]}`;
}

export function formatUptime(seconds: number): string {
	const days = Math.floor(seconds / 86400);
	const hours = Math.floor((seconds % 86400) / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const parts: string[] = [];
	if (days > 0) parts.push(`${days}d`);
	if (hours > 0) parts.push(`${hours}h`);
	if (minutes > 0) parts.push(`${minutes}m`);
	return parts.join(" ") || "<1m";
}
