import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import envGuard from "../extensions/env-guard.ts";

type Result = { content: { type: string; text: string }[]; structuredContent?: any } | undefined;
type Handler = (event: unknown, ctx: unknown) => Promise<any>;

async function setup(files: Record<string, string> = {}) {
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "env-guard-test-"));
	for (const [name, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
		fs.writeFileSync(path.join(cwd, name), text);
	}
	const handlers: Record<string, Handler> = {};
	envGuard({ on: (name: string, fn: Handler) => { handlers[name] = fn; }, registerCommand() {} } as never);
	const ctx = { cwd, hasUI: false };
	await handlers.session_start({}, ctx);

	const blocked = async (toolName: string, input: object) =>
		(await handlers.tool_call({ toolName, input }, ctx))?.block === true;
	const result = (text: string, structuredContent?: unknown, command = "run"): Promise<Result> =>
		handlers.tool_result(
			{ toolName: "bash", input: { command }, content: [{ type: "text", text }], structuredContent },
			ctx,
		);
	const output = async (text: string) => (await result(text))?.content[0].text ?? text;
	return { cwd, blocked, result, output };
}

test("shell: source identifiers and regexes are allowed", async () => {
	const { blocked } = await setup();
	for (const command of [
		'grep -rn "process.env.PORT" src',
		'node -e "console.log(process.env.PORT)"',
		"node -e 'const vars = process.env; console.log(1)'",
		"node -e 'const port = () => process.env.PORT'",
		"grep -rn process.env.PORT src > out.txt 2>&1",
		'rg "import .* from" src',
		"ls *.*",
		"cat .env.example",
	]) {
		assert.equal(await blocked("bash", { command }), false, command);
	}
});

test("shell: env files are blocked", async () => {
	const { blocked } = await setup({ "app.env": "A=1", "app.env.local": "A=1" });
	for (const command of [
		"cat .env",
		"cat .env.local",
		"cat .e*",
		"cat app.env",
		"cat app.env.local",
		"run --env-file=.env.local",
	]) {
		assert.equal(await blocked("bash", { command }), true, command);
	}
});

test("shell: paths and redirect targets are blocked without the file existing", async () => {
	const { blocked } = await setup();
	for (const command of [
		"cat ~/app.env.local",
		"cat ~/app.env",
		"type ~\\app.env.local",
		"run --env-file=../app.env",
		"printf x > ./app.env.local",
		"printf x > app.env.local",
		"printf x >>app.env",
		'printf x >| "app.env.local"',
	]) {
		assert.equal(await blocked("bash", { command }), true, command);
	}
});

test("file tools: `~\\` is a literal name on POSIX", { skip: process.platform === "win32" }, async () => {
	const { cwd, blocked } = await setup();
	fs.symlinkSync(".env", path.join(cwd, "~\\settings"));
	assert.equal(await blocked("write", { path: "~\\settings" }), true);
});

test("shell: a long star run does not backtrack", async () => {
	const { blocked } = await setup();
	const start = performance.now();
	assert.equal(await blocked("bash", { command: `ls ${"*".repeat(200)}x` }), false);
	assert.ok(performance.now() - start < 1_000);
});

test("file tools: aliases and dangling links to an env file are blocked", async () => {
	const { cwd, blocked } = await setup({ "notes.txt": "x" });
	// Junctions need no privilege on Windows; other platforms ignore the type.
	const link = (target: string, name: string) => fs.symlinkSync(target, path.join(cwd, name), "junction");
	assert.equal(await blocked("write", { path: "@.env" }), true);
	assert.equal(await blocked("write", { path: "@notes.txt" }), false);

	link(".env", "settings");
	assert.equal(await blocked("write", { path: "settings" }), true, "dangling");
	fs.writeFileSync(path.join(cwd, ".env"), "A=1");
	assert.equal(await blocked("write", { path: "settings" }), true);
	assert.equal(await blocked("write", { path: "@settings" }), true);

	link("loop-b", "loop-a");
	link("loop-a", "loop-b");
	assert.equal(await blocked("write", { path: "loop-a" }), false, "link loop ends");
});

test("values: comments, quotes and multi-line entries", async () => {
	const { output } = await setup({
		".env": [
			"PLAIN=plainvalue1 # prod",
			'QUOTED="quoted#value2" # prod',
			"HASH=hash#value3",
			"# COMMENTED=commented4",
			'PEM="-----BEGIN PRIVATE KEY-----',
			"keybodyline5",
			'-----END PRIVATE KEY-----"',
			'ESCAPED="escapedline6\\nescapedline7"',
			"export LAST='lastvalue8'",
		].join("\r\n"),
	});
	for (const secret of [
		"plainvalue1", "quoted#value2", "hash#value3", "keybodyline5", "escapedline6", "escapedline7", "lastvalue8",
	]) {
		const text = await output(`<${secret}>`);
		assert.ok(text.endsWith("<[REDACTED]>"), text);
	}
	for (const plain of ["commented4", "-----BEGIN PRIVATE KEY-----", "# prod"]) {
		assert.equal(await output(plain), plain);
	}
});

test("values: ordinary config values are not redacted", async () => {
	const { output } = await setup({
		".env": "NODE_ENV=development\nDB_HOST=localhost\nAPI=http://localhost:3000\nDATABASE_URL=postgres://u:p@db/app",
	});
	assert.equal(await output("development localhost http://localhost:3000"), "development localhost http://localhost:3000");
	assert.ok((await output("postgres://u:p@db/app")).endsWith("[REDACTED]"));
});

test("scan: deep, new and symlinked env files", async (t) => {
	const { cwd, output } = await setup({ "a/b/c/d/e/.env": "K=deepvalue1", "config.txt": "K=linkedvalue3" });
	assert.ok((await output("deepvalue1")).endsWith("[REDACTED]"));

	// Backdated so the new file changes the directory mtime even on a coarse clock.
	fs.utimesSync(path.join(cwd, "a"), new Date(0), new Date(0));
	await output("rescan");
	fs.writeFileSync(path.join(cwd, "a", ".env"), "K=freshvalue2");
	assert.ok((await output("freshvalue2")).endsWith("[REDACTED]"));

	try {
		fs.symlinkSync(path.join(cwd, "config.txt"), path.join(cwd, "a", "b", ".env"));
	} catch {
		return t.skip("no symlink privilege on Windows");
	}
	assert.ok((await output("linkedvalue3")).endsWith("[REDACTED]"));
});

test("structuredContent is redacted, also when content has no match", async () => {
	const { result } = await setup({ ".env": "K=structvalue1" });
	const cut = await result("truncated", { output: "x structvalue1", exit_code: 0 });
	assert.deepEqual(cut?.structuredContent, { output: "x [REDACTED]", exit_code: 0 });
	assert.equal(cut?.content[0].text, "truncated");

	const dump = await result("OTHER=short", { output: "OTHER=short", exit_code: 0 }, "printenv");
	assert.deepEqual(dump?.structuredContent, { output: "OTHER=[REDACTED]", exit_code: 0 });

	assert.equal(await result("clean", { output: "clean" }), undefined);
});
