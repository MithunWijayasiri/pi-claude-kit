import { cn } from "cn";
import { FastForwardIcon, RotateCcwIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { prefersReducedMotion } from "@/lib/kit";
import { BuiltInFooter, StatusLine } from "./Footers";
import { ToolBlock } from "./ToolBlock";

type Block =
	| { kind: "user" | "reply"; text: string }
	| { kind: "tool"; call: string; blocked?: boolean; output: ReactNode };

const Removed = ({ children }: { children: ReactNode }) => <span className="text-pi-error">- {children}{"\n"}</span>;
const Added = ({ children }: { children: ReactNode }) => <span className="text-pi-success">+ {children}</span>;
const PROMPT = "Checkout returns 401. Fix it.";
const BROKEN = "const key = process.env.PAY_KEY;";

const WITHOUT_KIT: Block[] = [
	{ kind: "user", text: PROMPT },
	{ kind: "tool", call: "read src/checkout.ts", output: BROKEN },
	{
		kind: "tool",
		call: "read .env",
		output: <span className="text-pi-error">{"PAYMENT_KEY=demo-4f81c9e2a7b3\nDB_PASSWORD=demo-hunter22-local"}</span>,
	},
	{
		kind: "tool",
		call: "edit src/checkout.ts",
		output: (
			<>
				<Removed>{BROKEN}</Removed>
				<Added>const key = process.env.PAYMENT_KEY;</Added>
			</>
		),
	},
	{ kind: "reply", text: "The variable is PAYMENT_KEY, not PAY_KEY. Fixed." },
];

const WITH_KIT: Block[] = [
	{ kind: "user", text: PROMPT },
	{
		kind: "tool",
		call: "read src/checkout.ts",
		output: (
			<>
				{BROKEN}
				<span className="mt-1 block text-pi-rule">
					[claude-kit] Rule .claude/rules/payments.md applies to `src/checkout.ts`. Follow it:{"\n"}Read keys with getKey(), never
					process.env.
				</span>
			</>
		),
	},
	{ kind: "tool", call: "read .env", blocked: true, output: 'env-guard: ".env" is a protected secret file. Access is blocked. Work with .env.example instead.' },
	{ kind: "tool", call: "read .env.example", output: "PAYMENT_KEY=" },
	{
		kind: "tool",
		call: "edit src/checkout.ts",
		output: (
			<>
				<Removed>{BROKEN}</Removed>
				<Added>const key = getKey("PAYMENT_KEY");</Added>
			</>
		),
	},
	{ kind: "reply", text: "The variable is PAYMENT_KEY. Fixed, using getKey() as your payments rule asks." },
];

const GAP_MS = 420;
const CHAR_MS = { user: 34, reply: 16 };
const TOOL_MS = 380;

function schedule(blocks: Block[]) {
	let at = GAP_MS;
	const starts = blocks.map((block) => {
		const start = at;
		at += (block.kind === "tool" ? TOOL_MS : block.text.length * CHAR_MS[block.kind]) + GAP_MS;
		return start;
	});
	return { starts, end: at };
}

/** Milliseconds since the run started, stopping at `end`. */
function useClock(end: number, run: unknown) {
	const [elapsed, setElapsed] = useState(0);
	const skipped = useRef(false);
	useEffect(() => {
		skipped.current = false;
		if (prefersReducedMotion()) {
			setElapsed(end);
			return;
		}
		setElapsed(0);
		const started = performance.now();
		let frame = requestAnimationFrame(function tick(now) {
			if (skipped.current) return;
			setElapsed(Math.min(now - started, end));
			if (now - started < end) frame = requestAnimationFrame(tick);
		});
		return () => cancelAnimationFrame(frame);
	}, [end, run]);
	const skip = () => {
		skipped.current = true;
		setElapsed(end);
	};
	return { elapsed, skip };
}

function Typed({ text, elapsed, charMs }: { text: string; elapsed: number; charMs: number }) {
	const shown = Math.floor(elapsed / charMs);
	const typing = elapsed >= 0 && shown < text.length;
	return (
		<>
			{text.slice(0, Math.max(0, shown))}
			{typing && <span aria-hidden="true" className="-mr-[1ch] inline-block h-[1.1em] w-[1ch] bg-current align-text-bottom" />}
			<span className="invisible">{text.slice(Math.max(0, shown))}</span>
		</>
	);
}

export function Session({ kit, onFinished, onReplay }: { kit: boolean; onFinished: () => void; onReplay: () => void }) {
	const blocks = kit ? WITH_KIT : WITHOUT_KIT;
	const { starts, end } = schedule(blocks);
	const [replays, setReplays] = useState(0);
	const { elapsed, skip } = useClock(end, `${kit}-${replays}`);
	const finished = elapsed >= end;

	useEffect(() => {
		if (finished) onFinished();
	}, [finished]);

	const replay = () => {
		onReplay();
		setReplays(replays + 1);
	};

	return (
		<section aria-label={`Example session ${kit ? "with" : "without"} pi-kit`} className="min-w-0">
			<div className="overflow-hidden rounded-xl border bg-card">
				<div className="flex min-h-[31.5rem] flex-col gap-2 p-3 sm:p-4">
					{blocks.map((block, i) => {
						const since = elapsed - starts[i];
						const hidden = since < 0 && "invisible";
						if (block.kind === "tool") {
							return (
								<ToolBlock key={`${kit}-${i}`} call={block.call} blocked={block.blocked} className={cn(hidden, !hidden && "animate-in fade-in duration-200")}>
									<div className={cn(since < TOOL_MS && "invisible")}>{block.output}</div>
								</ToolBlock>
							);
						}
						return (
							<p
								key={`${kit}-${i}`}
								className={cn(
									"font-mono text-[13px] leading-relaxed",
									block.kind === "user" ? "rounded-md bg-pi-user-bg px-3 py-2 text-pi-user" : "px-3 pt-1",
									hidden,
								)}
							>
								<Typed text={block.text} elapsed={since} charMs={CHAR_MS[block.kind]} />
							</p>
						);
					})}
				</div>
				<div className="border-t px-4 py-2.5 sm:px-6">
					{kit ? (
						<StatusLine
							status={{ dir: "shop", tokens: 12_400, cost: 0.04, speed: 61.3, branch: "fix/checkout-401", changed: 1, ahead: 2, pr: 12 }}
						/>
					) : (
						<BuiltInFooter />
					)}
				</div>
			</div>
			<div className="mt-3 flex items-start justify-between gap-4">
				<p className={cn("min-h-12 max-w-[52ch] pl-1 leading-snug transition-opacity duration-500", finished ? "opacity-100" : "opacity-0")}>
					{kit
						? "Fixed. The model saw no secrets, and your payments rule applied."
						: "Fixed. But two secrets are now in the model's context, and your payments rule never loaded."}
				</p>
				<Button variant="ghost" className="w-24 justify-start" onClick={finished ? replay : skip}>
					{finished ? <RotateCcwIcon /> : <FastForwardIcon />}
					{finished ? "Replay" : "Skip"}
				</Button>
			</div>
		</section>
	);
}
