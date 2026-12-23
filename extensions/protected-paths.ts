/**
 * Protected Paths Extension
 *
 * Blocks write and edit operations on protected paths.
 * `.env` files are env-guard.ts's job.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { followLinks, resolveToolPath } from "./lib/tool-path.ts";

const PROTECTED_DIRS = [".git", "node_modules"];

// Lowercased: Windows and default macOS filesystems resolve `.GIT` to `.git`.
function isInProtectedDir(path: string): boolean {
	const segments = path.toLowerCase().split(/[\\/]/);
	return PROTECTED_DIRS.some((dir) => segments.includes(dir));
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName !== "write" && event.toolName !== "edit") {
			return undefined;
		}

		const rawPath = event.input.path;
		if (typeof rawPath !== "string" || rawPath.length === 0) {
			return undefined;
		}

		// Both forms: a link can lead into a protected directory, or out of node_modules.
		const path = resolveToolPath(rawPath, ctx.cwd);
		if (isInProtectedDir(path) || isInProtectedDir(followLinks(path))) {
			if (ctx.hasUI) {
				ctx.ui.notify(`Blocked write to protected path: ${rawPath}`, "warning");
			}
			return { block: true, reason: `Path "${rawPath}" is protected` };
		}

		return undefined;
	});
}
