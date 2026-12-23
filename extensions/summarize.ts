/**
 * Custom Compaction Extension
 *
 * Supplies the summary for pi's own compaction via the `session_before_compact`
 * hook, so `preparation`, the cut point, kept messages, persistence, context
 * rebuild, threshold auto-compaction and overflow recovery all stay pi's.
 *
 * Applies to every compaction path: `/compact [instructions]`, the context
 * threshold, and overflow recovery. Returning nothing hands the turn back to
 * pi's default summarizer, which is also the fallback for every failure here.
 */

import { randomUUID } from "node:crypto";
import type { ExtensionAPI, FileOperations, SessionEntry } from "@earendil-works/pi-coding-agent";
import { convertToLlm, serializeConversation } from "@earendil-works/pi-coding-agent";

// Bounds what the model sees. `details` keeps every path, so later compactions
// still know what was omitted.
const MAX_LISTED_FILES = 100;

interface FileDetails {
	readFiles: string[];
	modifiedFiles: string[];
}

const SYSTEM_PROMPT = [
	"You are a context summarization assistant.",
	"Read the conversation, then produce a structured summary in the exact format specified.",
	"Do NOT continue the conversation. Do NOT answer questions from it. Do NOT call tools.",
	"Output only the summary.",
].join(" ");

const SUMMARY_FORMAT = `## Primary Request and Intent
- All explicit user requests in detail, including the original ask and how it evolved.

## Constraints & Preferences
- Rules, styles, tools, or approaches the user stated or rejected.

## Key Technical Concepts
- Frameworks, APIs, patterns, and domain terms in play.

## Files and Code
- For each file read, created, or modified: exact path, why it matters, and key snippets (exact code for recent edits).

## Errors and Fixes
- Each error hit, how it was fixed, and any user feedback on the fix.

## Problem Solving
- Solved problems, and ongoing troubleshooting with current hypotheses.

## All User Messages
- Every non-tool-result user message, verbatim or near-verbatim, in order.

## Pending Tasks
- Tasks explicitly asked for and not yet done.

## Current Work
- Precisely what was being worked on right before this summary: files, code, state.

## Next Step
- Only if directly in line with the latest user request. Quote the most recent relevant user or assistant text verbatim.`;

function buildPrompt(input: {
	history: string;
	turnPrefix: string;
	previousSummary?: string;
	customInstructions?: string;
}): string {
	const parts = [`<conversation>\n${input.history}\n</conversation>`];

	if (input.turnPrefix) {
		parts.push(
			`<current-turn-prefix>\n${input.turnPrefix}\n</current-turn-prefix>`,
			"The current-turn-prefix is the beginning of an unfinished turn. Its remainder is kept verbatim after this summary, so record what the user asked for and what was established, and do not try to reconstruct later messages.",
		);
	}

	if (input.previousSummary) {
		parts.push(
			`<previous-summary>\n${input.previousSummary}\n</previous-summary>`,
			"The previous-summary is being replaced by yours. Preserve every fact from it that is still relevant; anything you leave out is lost.",
		);
	}

	parts.push(`Output the summary in exactly this format:\n\n${SUMMARY_FORMAT}`);

	if (input.customInstructions) {
		parts.push(`Additional focus for this summary: ${input.customInstructions}`);
	}

	return parts.join("\n\n");
}

function computeFileLists(fileOps: FileOperations): FileDetails {
	return { readFiles: [...fileOps.read], modifiedFiles: [...fileOps.edited, ...fileOps.written] };
}

// Pi does not carry file lists forward from extension summaries, so replay every
// compaction already on this branch. Each one holds the running total.
function previousFileLists(branchEntries: SessionEntry[]): FileDetails {
	const readFiles: string[] = [];
	const modifiedFiles: string[] = [];

	for (const entry of branchEntries) {
		if (entry.type !== "compaction" || typeof entry.details !== "object" || entry.details === null) continue;
		const details = entry.details as Partial<FileDetails>;
		if (Array.isArray(details.readFiles)) {
			for (const file of details.readFiles) if (typeof file === "string") readFiles.push(file);
		}
		if (Array.isArray(details.modifiedFiles)) {
			for (const file of details.modifiedFiles) if (typeof file === "string") modifiedFiles.push(file);
		}
	}

	return { readFiles, modifiedFiles };
}

// Oldest touch first, so the cap drops the stalest paths.
function byLastTouch(paths: string[]): string[] {
	const seen = new Set<string>();
	for (const path of paths) {
		seen.delete(path);
		seen.add(path);
	}
	return [...seen];
}

function mergeFileLists(...lists: FileDetails[]): { details: FileDetails; text: string } {
	const everModified = new Set(lists.flatMap((list) => list.modifiedFiles));
	// Reading a modified file again counts as a touch.
	const modified = byLastTouch(
		lists.flatMap((list) => [...list.readFiles.filter((file) => everModified.has(file)), ...list.modifiedFiles]),
	);
	const read = byLastTouch(lists.flatMap((list) => list.readFiles)).filter((file) => !everModified.has(file));

	const sections = [formatFileList("read-files", read), formatFileList("modified-files", modified)].filter(Boolean);
	return { details: { readFiles: read, modifiedFiles: modified }, text: sections.length === 0 ? "" : `\n\n${sections.join("\n\n")}` };
}

function formatFileList(tag: string, files: string[]): string {
	if (files.length === 0) return "";
	const lines = files.slice(-MAX_LISTED_FILES).sort();
	if (files.length > lines.length) lines.push(`[${files.length - lines.length} older files omitted]`);
	return `<${tag}>\n${lines.join("\n")}\n</${tag}>`;
}

export default function (pi: ExtensionAPI) {
	pi.on("session_before_compact", async (event, ctx) => {
		const { preparation, branchEntries, customInstructions, signal } = event;
		const { messagesToSummarize, turnPrefixMessages, isSplitTurn, previousSummary, tokensBefore, firstKeptEntryId } =
			preparation;

		// Abort before any work or UI: the user cancelled, so stay silent.
		if (signal.aborted) return;

		const model = ctx.model;
		if (!model || !ctx.modelRegistry.hasConfiguredAuth(model)) {
			if (ctx.hasUI) ctx.ui.notify("Compaction: no usable model, using default compaction", "warning");
			return;
		}

		const prompt = buildPrompt({
			history: serializeConversation(convertToLlm(messagesToSummarize)),
			turnPrefix: isSplitTurn ? serializeConversation(convertToLlm(turnPrefixMessages)) : "",
			previousSummary,
			customInstructions,
		});

		if (ctx.hasUI) {
			ctx.ui.notify(
				`Compaction: summarizing ${messagesToSummarize.length + (isSplitTurn ? turnPrefixMessages.length : 0)} messages (${tokensBefore.toLocaleString()} tokens)`,
				"info",
			);
		}

		try {
			// Not `complete`: only the simple API routes virtual models and fits maxTokens to the context window.
			const stream = ctx.modelRegistry.streamSimple(
				model,
				{
					systemPrompt: SYSTEM_PROMPT,
					messages: [
						{
							role: "user" as const,
							content: [{ type: "text" as const, text: prompt }],
							timestamp: Date.now(),
						},
					],
				},
				{ signal, cacheRetention: "none", sessionId: randomUUID() },
			);
			const response = await stream.result();

			// A truncated or tool-calling response must not become a session checkpoint.
			if (response.stopReason === "length" || response.stopReason === "error") {
				if (!signal.aborted && ctx.hasUI) {
					ctx.ui.notify(
						`Compaction: summary ${response.stopReason === "length" ? "hit the token cap" : "failed"}, using default compaction`,
						"warning",
					);
				}
				return;
			}
			if (response.content.some((block) => block.type === "toolCall")) {
				if (ctx.hasUI) ctx.ui.notify("Compaction: summary tried to call a tool, using default compaction", "warning");
				return;
			}

			const summary = response.content
				.filter((block): block is { type: "text"; text: string } => block.type === "text")
				.map((block) => block.text)
				.join("\n")
				.trim();

			if (!summary) {
				if (!signal.aborted && ctx.hasUI) {
					ctx.ui.notify("Compaction: empty summary, using default compaction", "warning");
				}
				return;
			}

			const fileLists = mergeFileLists(previousFileLists(branchEntries), computeFileLists(preparation.fileOps));

			return {
				compaction: {
					summary: summary + fileLists.text,
					firstKeptEntryId,
					tokensBefore,
					usage: response.usage,
					details: fileLists.details,
				},
			};
		} catch (error) {
			// Abort is the user cancelling, not a failure. Fall back either way:
			// overflow recovery needs a compaction to succeed.
			if (signal.aborted) return;
			const message = error instanceof Error ? error.message : String(error);
			if (ctx.hasUI) ctx.ui.notify(`Compaction failed: ${message}. Using default compaction`, "error");
			return;
		}
	});
}
