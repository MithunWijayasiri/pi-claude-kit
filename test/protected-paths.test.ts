import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import protectedPaths from "../extensions/protected-paths.ts";

type Handler = (event: unknown, ctx: unknown) => Promise<{ block?: boolean } | undefined>;

let handler: Handler;
protectedPaths({ on: (_name: string, fn: Handler) => { handler = fn; } } as never);

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "protected-paths-test-"));
fs.mkdirSync(path.join(cwd, ".git", "hooks"), { recursive: true });
// Junctions need no privilege on Windows; other platforms ignore the type.
fs.symlinkSync(path.join(cwd, ".git"), path.join(cwd, "meta"), "junction");

async function blocked(file: string, from = cwd): Promise<boolean> {
	return (await handler({ toolName: "write", input: { path: file } }, { cwd: from, hasUI: false }))?.block === true;
}

test("blocks every spelling of a protected path", async () => {
	for (const file of [
		".git/config",
		"@.git/hooks/pre-commit",
		".GIT/config",
		"node_modules/x/index.js",
		"src/../.git/config",
		"meta/config",
		"meta/new-dir/new-file",
	]) {
		assert.equal(await blocked(file), true, file);
	}
	assert.equal(await blocked("hooks/pre-commit", path.join(cwd, ".git")), true, "cwd inside .git");
});

test("allows lookalikes", async () => {
	for (const file of [".github/workflows/ci.yml", ".gitignore", "src/new.ts"]) {
		assert.equal(await blocked(file), false, file);
	}
});
