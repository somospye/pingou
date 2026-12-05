/**
 * Runs the suite with coverage and enforces the project thresholds. Bun's
 * built-in `coverageThreshold` is applied per file in this version, so the
 * gate is computed from the aggregate row instead.
 */
const proc = Bun.spawn(["bun", "test", "--coverage"], {
	stdout: "pipe",
	stderr: "pipe",
	env: process.env,
});
const [stdout, stderr] = await Promise.all([
	new Response(proc.stdout).text(),
	new Response(proc.stderr).text(),
]);
const output = `${stdout}${stderr}`;
process.stdout.write(output);
const exitCode = await proc.exited;
if (exitCode !== 0) process.exit(exitCode);

const match = output.match(/All files\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/);
if (!match?.[1] || !match[2]) {
	console.error("No se pudo leer la tabla de cobertura.");
	process.exit(1);
}
const functions = Number.parseFloat(match[1]);
const lines = Number.parseFloat(match[2]);
const MIN_LINES = 85;
const MIN_FUNCTIONS = 80;
console.log(`\nCobertura: ${lines}% líneas (mín ${MIN_LINES}), ${functions}% funciones (mín ${MIN_FUNCTIONS})`);
if (lines < MIN_LINES || functions < MIN_FUNCTIONS) {
	console.error("Cobertura por debajo del umbral.");
	process.exit(1);
}
