import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "read-guard-test-"));
// Set before pi loads: the image setting is read from the agent dir.
process.env.PI_CODING_AGENT_DIR = path.join(cwd, "agent");
fs.mkdirSync(process.env.PI_CODING_AGENT_DIR);

const { default: readBinaryGuard } = await import("../extensions/read-binary-guard.ts");
let tool: any;
readBinaryGuard({ registerTool: (definition: unknown) => { tool = definition; } } as never);

async function read(name: string, data?: string | Buffer) {
	if (data !== undefined) fs.writeFileSync(path.join(cwd, name), data);
	return tool.execute("t1", { path: name }, undefined, undefined, { cwd, isProjectTrusted: () => true });
}

test("text that starts like a binary signature is shown", async () => {
	for (const text of ["MZ = 1\n", "BZh = 1\n"]) {
		assert.equal((await read("a.py", text)).content[0].text, text);
	}
});

test("binaries are named and skipped", async () => {
	const cases: [string | Buffer, string][] = [
		[Buffer.from([0x4d, 0x5a, 0x90, 0x00]), "Windows PE"],
		[Buffer.from([0x42, 0x5a, 0x68, 0x39, 0x90]), "bzip2"],
		["%PDF-1.4\nascii only", "PDF document"],
		[Buffer.from([0x61, 0x00]), "binary file"],
	];
	for (const [data, type] of cases) {
		assert.ok((await read("a.bin", data)).content[0].text.startsWith(`Skipped ${type}`), type);
	}
});

test("hint paths are shell-quoted", async () => {
	const { text } = (await read("it's a.bin", Buffer.from([0]))).content[0];
	assert.ok(text.includes(`xxd '${path.join(cwd, "it")}'\\''s a.bin' | head`), text);
});

test("the image auto-resize setting is honored", async () => {
	const settings = path.join(process.env.PI_CODING_AGENT_DIR!, "settings.json");
	const width = async (autoResize: boolean) => {
		fs.writeFileSync(settings, JSON.stringify({ images: { autoResize } }));
		const image = (await read("big.png", png(4000, 10))).content.find((block: any) => block.type === "image");
		return Buffer.from(image.data, "base64").readUInt32BE(16);
	};
	assert.equal(await width(false), 4000);
	assert.ok((await width(true)) < 4000);
});

function png(width: number, height: number): Buffer {
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(crc32(body), body.length + 4);
		return out;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8; // 8-bit grayscale
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

function crc32(data: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of data) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
	}
	return (crc ^ 0xffffffff) >>> 0;
}
