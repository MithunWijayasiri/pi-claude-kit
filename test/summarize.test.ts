import assert from "node:assert/strict";
import { test } from "node:test";
import summarize from "../extensions/summarize.ts";

type Handler = (event: unknown, ctx: unknown) => Promise<any>;

let handler: Handler;
summarize({ on: (_name: string, fn: Handler) => { handler = fn; } } as never);

async function compact(previous: object | undefined, ops: { read?: string[]; written?: string[] }) {
	// Only the simple API: a call to `complete` would throw here and fall back to undefined.
	const modelRegistry = {
		hasConfiguredAuth: () => true,
		streamSimple: () => ({
			result: async () => ({ stopReason: "stop", content: [{ type: "text", text: "SUMMARY" }] }),
		}),
	};
	const result = await handler(
		{
			signal: new AbortController().signal,
			branchEntries: previous ? [{ type: "compaction", details: previous }] : [],
			preparation: {
				messagesToSummarize: [],
				turnPrefixMessages: [],
				isSplitTurn: false,
				tokensBefore: 1,
				firstKeptEntryId: "e1",
				fileOps: { read: new Set(ops.read), written: new Set(ops.written), edited: new Set() },
			},
		},
		{ model: {}, hasUI: false, modelRegistry },
	);
	return result.compaction as { summary: string; details: object };
}

const files = (count: number) => Array.from({ length: count }, (_, i) => `f${String(i + 1).padStart(3, "0")}`);

test("omitted files are still reported by later compactions", async () => {
	const first = await compact(undefined, { read: files(101) });
	assert.ok(first.summary.includes("[1 older files omitted]"));
	const second = await compact(first.details, {});
	assert.ok(second.summary.includes("[1 older files omitted]"));
});

test("reading a modified file again keeps it in the capped list", async () => {
	const first = await compact(undefined, { written: files(100) });
	const { summary } = await compact(first.details, { read: ["f001"], written: ["f101"] });
	assert.ok(summary.includes("f001\n"));
	assert.ok(!summary.includes("f002\n"));
	assert.ok(!summary.includes("<read-files>"));
});
