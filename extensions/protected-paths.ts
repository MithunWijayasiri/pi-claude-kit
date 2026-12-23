/**
 * Protected Paths Extension
 *
 * Blocks write and edit operations on protected paths.
 * `.env` files are env-guard.ts's job.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName !== "write" && event.toolName !== "edit") {
			return undefined;
		}

		const rawPath = event.input.path;
		if (typeof rawPath !== "string" || rawPath.length === 0) {
			return undefined;
		}

		// Normalize separators so segment checks work on Windows and POSIX.
		const normalized = rawPath.replace(/\\/g, "/");
		const segments = normalized.split("/").filter((s) => s.length > 0);
		const isProtected =
			segments.includes(".git") ||
			segments.includes("node_modules");

		if (isProtected) {
			if (ctx.hasUI) {
				ctx.ui.notify(`Blocked write to protected path: ${rawPath}`, "warning");
			}
			return { block: true, reason: `Path "${rawPath}" is protected` };
		}

		return undefined;
	});
}
