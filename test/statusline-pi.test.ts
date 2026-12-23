import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import statusline from "../extensions/statusline-pi.ts";

type Handler = (event: unknown, ctx: unknown) => Promise<unknown>;

function setup(t: { after(fn: () => unknown): void }, options: { cwd: string; tokens?: number | null; statuses?: string[] }) {
	const handlers: Record<string, Handler> = {};
	const commands: Record<string, Handler> = {};
	statusline({
		on: (name: string, fn: Handler) => { handlers[name] = fn; },
		registerCommand: (name: string, command: { handler: Handler }) => { commands[name] = command.handler; },
	} as never);

	let footer: { render(width: number): string[] } | undefined;
	let onRender = () => {};
	const theme = { fg: (_color: string, text: string) => text };
	const footerData = {
		onBranchChange: () => () => {},
		getGitBranch: () => "main",
		getExtensionStatuses: () => new Map((options.statuses ?? []).map((status, i) => [String(i), status])),
	};
	const ctx = {
		cwd: options.cwd,
		hasUI: true,
		model: { id: "m", contextWindow: 200_000 },
		getContextUsage: () => ({ tokens: options.tokens ?? null }),
		sessionManager: { getBranch: () => [], getEntries: () => [] },
		ui: {
			notify() {},
			setFooter: (create: any) => {
				footer = create?.({ requestRender: () => onRender() }, theme, footerData);
			},
		},
	};
	t.after(() => handlers.session_shutdown({}, ctx));
	const rendered = () => new Promise<void>((resolve) => { onRender = resolve; });
	return { handlers, commands, ctx, rendered, lines: () => footer!.render(200) };
}

const plainDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "statusline-test-"));

function repo(): string {
	const cwd = plainDir();
	execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
	fs.writeFileSync(path.join(cwd, "new.txt"), "x");
	return cwd;
}

// git logs every command it runs here.
const trace = path.join(plainDir(), "trace.log");
process.env.GIT_TRACE2 = trace;
const statusRuns = () => (fs.readFileSync(trace, "utf8").match(/ start .*--no-optional-locks status/g) ?? []).length;

test("a failed git status shows ?, not a clean tree", async (t) => {
	const { handlers, ctx, rendered, lines } = setup(t, { cwd: plainDir() });
	const done = rendered();
	await handlers.session_start({}, ctx);
	await done;
	assert.equal(lines()[1], "main [?]");
});

test("git changes are counted, and a request during a refresh is not dropped", async (t) => {
	const cwd = repo();
	const before = statusRuns();
	const { handlers, ctx, rendered, lines } = setup(t, { cwd });
	await handlers.session_start({}, ctx); // starts the refresh
	void handlers.tool_result({}, ctx); // arrives while it runs
	await rendered(); // the queued call itself resolves at once
	await rendered();
	assert.equal(lines()[1], "main [1 file, +1]");
	assert.equal(statusRuns() - before, 2);
});

test("a disabled footer does not run git on tool results", async (t) => {
	const { handlers, commands, ctx, rendered } = setup(t, { cwd: repo() });
	const done = rendered();
	await handlers.session_start({}, ctx);
	await done;
	await commands["statusline-pi"]({}, ctx);
	const before = statusRuns();
	await handlers.tool_result({}, ctx);
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal(statusRuns(), before);
});

for (const teardown of ["toggle", "shutdown"]) {
	test(`a queued refresh is dropped on ${teardown}`, async (t) => {
		const before = statusRuns();
		// Not a repository, so no slow `gh` call delays the queued refresh.
		const { handlers, commands, ctx } = setup(t, { cwd: plainDir() });
		await handlers.session_start({}, ctx); // starts the refresh
		void handlers.tool_result({}, ctx); // queues another
		if (teardown === "toggle") await commands["statusline-pi"]({}, ctx);
		else await handlers.session_shutdown({}, ctx);
		await new Promise((resolve) => setTimeout(resolve, 2_000));
		assert.equal(statusRuns() - before, 1);
	});
}

test("unknown context usage shows ?, and a measured zero shows 0", (t) => {
	const cwd = plainDir();
	const first = (tokens: number | null) => {
		const { handlers, ctx, lines } = setup(t, { cwd, tokens });
		void handlers.session_start({}, ctx);
		return lines()[0];
	};
	assert.ok(first(null).includes("?/200K"));
	assert.ok(first(0).includes(" 0/200K"));
});

test("extension statuses stay on one row", (t) => {
	const { handlers, ctx, lines } = setup(t, { cwd: plainDir(), statuses: ["a\r\nb\tc"] });
	void handlers.session_start({}, ctx);
	assert.equal(lines().at(-1), "a b c");
});
