import { cn } from "cn";
import { useEffect, useState } from "react";
import { $kit, prefersReducedMotion, useShared } from "@/lib/kit";
import { ToolBlock } from "./ToolBlock";

interface Attempt {
	call: string;
	/** Text between ‹ and › is a secret value. */
	off: string;
	on: string;
	verdict: "Blocked" | "Redacted" | "Skipped" | "Allowed";
}

const ENV = "PAYMENT_KEY=‹demo-4f81c9e2a7b3›\nDB_PASSWORD=‹demo-hunter22-local›";
const NOTICE =
	"[env-guard] Secret values redacted ([REDACTED]). KEY names preserved. See .env.example for safe schema reference. (1 value)\n\n";

// Stands in for what a binary looks like once decoded as UTF-8.
const garbage = (magic: string) => {
	const glyphs = "����¤¬§þÐ¶x7Kq%~^��=)Ø";
	let seed = 7;
	let out = magic;
	for (let i = 0; i < 520; i++) {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		out += glyphs[Math.floor((seed / 2147483648) * glyphs.length)];
	}
	return out;
};

const GUARDS: { name: string; does: string; attempts: Attempt[] }[] = [
	{
		name: "env-guard",
		does: "Keeps .env files and their values away from the model.",
		attempts: [
			{
				call: "read .env",
				off: ENV,
				on: 'env-guard: ".env" is a protected secret file. Access is blocked. Work with .env.example instead, or edit secrets manually outside the agent.',
				verdict: "Blocked",
			},
			{
				call: "bash cat .en*",
				off: ENV,
				on: "env-guard: shell access to .env files is blocked (no cat/grep/cp/base64/python workarounds). Use .env.example for variable names.",
				verdict: "Blocked",
			},
			{
				call: "bash grep -r PAYMENT_KEY .",
				off: "./.env:PAYMENT_KEY=‹demo-4f81c9e2a7b3›\n./.env.example:PAYMENT_KEY=",
				on: `${NOTICE}./.env:PAYMENT_KEY=‹demo-4f81c9e2a7b3›\n./.env.example:PAYMENT_KEY=`,
				verdict: "Redacted",
			},
			{ call: "bash echo $DB_PASSWORD", off: "‹demo-hunter22-local›", on: `${NOTICE}‹demo-hunter22-local›`, verdict: "Redacted" },
			{ call: "read .env.example", off: "PAYMENT_KEY=\nDB_PASSWORD=", on: "PAYMENT_KEY=\nDB_PASSWORD=", verdict: "Allowed" },
		],
	},
	{
		name: "read-binary-guard",
		does: "Swaps binary files for a type, a size and a way to inspect them.",
		attempts: [
			{
				call: "read report.xlsx",
				off: garbage("PK"),
				on: "Skipped ZIP archive (.zip/.jar/.docx/.xlsx) (46.9KB): ~/shop/report.xlsx\nNot shown to save context.\nbash: `unzip -l '~/shop/report.xlsx'`",
				verdict: "Skipped",
			},
			{
				call: "read setup.exe",
				off: garbage("MZ"),
				on: "Skipped Windows PE (.exe/.dll) (2.3MB): ~/shop/setup.exe\nNot shown to save context.\nbash: `file '~/shop/setup.exe'`, `xxd '~/shop/setup.exe' | head`",
				verdict: "Skipped",
			},
		],
	},
	{
		name: "protected-paths",
		does: "Stops write and edit inside .git and node_modules.",
		attempts: [
			{ call: "write .git/config", off: "Wrote .git/config", on: 'Path ".git/config" is protected', verdict: "Blocked" },
			{
				call: "edit node_modules/react/index.js",
				off: "Edited node_modules/react/index.js",
				on: 'Path "node_modules/react/index.js" is protected',
				verdict: "Blocked",
			},
		],
	},
];

const MASK = "[REDACTED]";
const NOISE = "#%&/=?*+x0";
const FRAMES = 14;

/** Scrambles a secret into its replacement. */
function Redacting({ secret }: { secret: string }) {
	const [frame, setFrame] = useState(0);
	useEffect(() => {
		if (frame === FRAMES) return;
		if (prefersReducedMotion()) {
			setFrame(FRAMES);
			return;
		}
		const timer = setTimeout(() => setFrame(frame + 1), 45);
		return () => clearTimeout(timer);
	}, [frame]);

	const progress = frame / FRAMES;
	const length = Math.round(secret.length + (MASK.length - secret.length) * progress);
	const settled = Math.floor(MASK.length * progress);
	const char = (i: number) => {
		if (i < settled) return MASK[i];
		return frame === 0 ? secret[i] : NOISE[(i * 7 + frame * 3) % NOISE.length];
	};
	return <span className="font-bold text-pi-warning">{Array.from({ length }, (_, i) => char(i)).join("")}</span>;
}

function Output({ text, kit }: { text: string; kit: boolean }) {
	return text.split(/[‹›]/).map((part, i) => {
		if (i % 2 === 0) return part;
		return kit ? <Redacting key={i} secret={part} /> : <span key={i} className="font-bold text-pi-error">{part}</span>;
	});
}

export default function Guards() {
	const kit = useShared($kit);
	const [selected, setSelected] = useState(GUARDS[0].attempts[2]);
	const [run, setRun] = useState(0);
	const blocked = kit && selected.verdict === "Blocked";

	return (
		<div className="grid gap-10 lg:grid-cols-2 lg:gap-14">
			<div className="space-y-7">
				{GUARDS.map(({ name, does, attempts }) => (
					<div key={name}>
						<h3 className="font-mono font-bold">{name}</h3>
						<p className="mt-0.5 text-muted-foreground">{does}</p>
						<div className="mt-3 flex flex-wrap gap-2">
							{attempts.map((attempt) => (
								<button
									key={attempt.call}
									type="button"
									aria-pressed={selected === attempt}
									onClick={() => {
										setSelected(attempt);
										setRun(run + 1);
									}}
									className="rounded-md border border-input px-2.5 py-1.5 text-left font-mono text-[13px] transition-transform hover:bg-accent focus-visible:outline-2 active:scale-95 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:font-bold aria-pressed:text-primary-foreground"
								>
									{attempt.call}
								</button>
							))}
						</div>
					</div>
				))}
			</div>
			<div className="lg:sticky lg:top-24 lg:self-start" aria-live="polite">
				<p className="mb-2 text-muted-foreground">What the model gets:</p>
				<div className="min-h-[17rem]">
					<ToolBlock
						key={`${run}-${kit}`}
						call={selected.call}
						blocked={blocked}
						className={cn("animate-in duration-200 fade-in", blocked ? "slide-in-from-right-4" : "slide-in-from-bottom-1")}
					>
						<Output text={kit ? selected.on : selected.off} kit={kit} />
					</ToolBlock>
					<p className="mt-3 text-xl font-bold">{kit || selected.verdict === "Allowed" ? selected.verdict : "Let through"}</p>
				</div>
			</div>
		</div>
	);
}
