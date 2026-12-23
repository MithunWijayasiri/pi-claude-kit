/**
 * Read Binary Guard Extension
 *
 * Overrides `read` so binary and non-UTF-8 files never reach the model context.
 *
 * The built-in read tool always decodes bytes as UTF-8, so a .exe or .zip
 * becomes a wall of replacement characters and NULs. This extension reuses the
 * built-in definition and overrides only its file operations, so path
 * resolution (~, @, unicode spaces), image handling, truncation, description,
 * prompt text, renderers, abort handling, and structuredContent stay built-in.
 *
 * Per read:
 *   - image per the built-in's own detection -> built in handles it
 *   - whole buffer is text -> built in reads it (offset/limit/truncation)
 *   - otherwise -> result swapped for a "Skipped <type>" message, not an error
 *
 * The whole file is checked, not a prefix, so binary tails cannot slip through.
 * A skip is a normal result on purpose: a file we chose not to show is not a
 * failure, and a red error in the transcript would read as one.
 */

import type { AgentToolResult, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	createReadToolDefinition,
	detectSupportedImageMimeTypeFromFile,
	formatSize,
	type ReadToolDetails,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";

const utf8 = new TextDecoder("utf-8", { fatal: true });

// Names a file already known to be binary. Not proof on its own: `MZ` and `BZh`
// are also how a text file can start.
function magicType(buffer: Buffer): string | undefined {
	if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) return "Windows PE (.exe/.dll)";
	if (buffer.length >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) return "ELF binary";
	if (buffer.length >= 4 && buffer[0] === 0xca && buffer[1] === 0xfe && buffer[2] === 0xba && buffer[3] === 0xbe) return "Mach-O binary";
	if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) return "ZIP archive (.zip/.jar/.docx/.xlsx)";
	if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) return "gzip archive";
	if (buffer.length >= 3 && buffer[0] === 0x42 && buffer[1] === 0x5a && buffer[2] === 0x68) return "bzip2 archive";
	if (buffer.length >= 6 && buffer[0] === 0x37 && buffer[1] === 0x7a && buffer[2] === 0xbc && buffer[3] === 0xaf && buffer[4] === 0x27 && buffer[5] === 0x1c) return "7z archive";
	if (buffer.length >= 4 && buffer[0] === 0xfd && buffer[1] === 0x37 && buffer[2] === 0x7a && buffer[3] === 0x58) return "xz archive";
	return undefined;
}

function binaryReason(buffer: Buffer): string | undefined {
	// UTF-16 first: it is text, but the built-in would mangle it into nonsense.
	if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return "UTF-16 LE text";
	if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return "UTF-16 BE text";

	// PDF can be valid ASCII throughout, so it would otherwise pass as text.
	if (buffer.toString("latin1", 0, 5) === "%PDF-") return "PDF document";

	if (buffer.includes(0)) return magicType(buffer) ?? "binary file";

	try {
		utf8.decode(buffer);
	} catch {
		return magicType(buffer) ?? "non-UTF-8 text or binary";
	}
	return undefined;
}

// Type hints avoid `strings`, which Git Bash does not ship.
function skipMessage(type: string, size: number, path: string): string {
	const quoted = `'${path.replaceAll("'", "'\\''")}'`;
	const hint = type.startsWith("UTF-16")
		? `bash: \`iconv -f UTF-16 -t UTF-8 ${quoted}\``
		: type.startsWith("ZIP")
			? `bash: \`unzip -l ${quoted}\``
			: `bash: \`file ${quoted}\`, \`xxd ${quoted} | head\``;
	return `Skipped ${type} (${formatSize(size)}): ${path}\nNot shown to save context.\n${hint}`;
}

function skipResult(text: string): AgentToolResult<ReadToolDetails | undefined> {
	return { content: [{ type: "text", text }], details: undefined, structuredContent: text };
}

export default function (pi: ExtensionAPI) {
	// Metadata only (description, schema, prompt text, renderers). Its execute is
	// never called: the per-call definition below runs instead.
	const meta = createReadToolDefinition(process.cwd());

	pi.registerTool({
		...meta,
		description: `${meta.description} Binary and non-UTF-8 files are skipped with a type hint.`,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			let skipped = "";
			const imagePaths = new Set<string>();
			const settings = SettingsManager.create(ctx.cwd, undefined, { projectTrusted: ctx.isProjectTrusted() });
			const tool = createReadToolDefinition(ctx.cwd, {
				autoResizeImages: settings.getImageAutoResize(),
				operations: {
					// All three are needed: passing `operations` replaces the built-in's
					// defaults wholesale, so an omitted detectImageMimeType makes images
					// decode as UTF-8 text.
					access: (absolutePath) => access(absolutePath, constants.R_OK),
					detectImageMimeType: async (absolutePath) => {
						const mimeType = await detectSupportedImageMimeTypeFromFile(absolutePath);
						if (mimeType) imagePaths.add(absolutePath);
						return mimeType;
					},
					readFile: async (absolutePath) => {
						const buffer = await readFile(absolutePath);
						if (imagePaths.has(absolutePath)) return buffer;
						const reason = binaryReason(buffer);
						if (!reason) return buffer;
						skipped = skipMessage(reason, buffer.length, absolutePath);
						return Buffer.alloc(0);
					},
				},
			});

			try {
				const result = await tool.execute(toolCallId, params, signal, onUpdate, ctx);
				return skipped ? skipResult(skipped) : result;
			} catch (error) {
				// An offset past the empty placeholder buffer says nothing useful
				// about a file we are not showing anyway.
				if (skipped) return skipResult(skipped);
				throw error;
			}
		},
	});
}
