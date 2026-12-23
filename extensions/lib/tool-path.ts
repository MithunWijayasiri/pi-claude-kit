// Shared by env-guard and protected-paths. pi loads only direct children of
// extensions/ and subdirectories with an index file, so this is not an extension.

import { readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
const MAX_LINK_HOPS = 40;

/** Absolute path pi's file tools use for a `path` argument. pi does not export its own resolver. */
export function resolveToolPath(rawPath: string, cwd: string): string {
	let path = rawPath.replace(UNICODE_SPACES, " ").replace(/^@/, "");
	if (process.platform === "win32" && !path.includes("\\")) {
		path = path.replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?=\/|$)/i, "$1:/");
	}
	// `~\` is a literal name on POSIX.
	path = path.replace(process.platform === "win32" ? /^~(?=$|[\\/])/ : /^~(?=$|\/)/, () => homedir());
	if (path.startsWith("file://")) path = fileURLToPath(path);
	return resolve(cwd, path);
}

/** Where a write to `path` lands: follows symlinks, including dangling ones and those in parent directories. */
export function followLinks(path: string, hops = 0): string {
	try {
		return realpathSync.native(path);
	} catch {
		// Missing file or dangling link: resolve the parent, then the link itself.
	}
	const parent = dirname(path);
	if (parent === path || hops >= MAX_LINK_HOPS) return path;
	const located = join(followLinks(parent, hops), basename(path));
	let target: string;
	try {
		target = readlinkSync(located);
	} catch {
		return located;
	}
	return followLinks(resolve(dirname(located), target), hops + 1);
}
