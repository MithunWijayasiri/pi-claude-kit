import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

export const WINDOW = 1_000_000;

const compact = (n: number) => (n >= 1_000_000 ? `${Math.round(n / 1_000_000)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}K` : `${n}`);

export interface Status {
	dir: string;
	tokens: number;
	cost: number;
	/** Undefined shows as `--`, as before the first reply. */
	speed?: number;
	branch: string;
	changed: number;
	ahead: number;
	pr: number;
}

export type SegmentId = "dir" | "model" | "context" | "cost" | "speed" | "branch" | "changes" | "sync" | "pr";

/** The footer's segments, with the same color thresholds as `statusline-pi.ts`. */
export function statusSegments(status: Status): Record<SegmentId, ReactNode> {
	const ratio = status.tokens / WINDOW;
	const contextColor = ratio < 0.5 ? "text-pi-success" : ratio < 0.7 ? "text-pi-warning" : "text-pi-error";
	const { speed } = status;
	const speedColor =
		speed === undefined ? "text-pi-muted" : speed >= 20 ? "text-pi-success" : speed >= 5 ? "text-pi-warning" : "text-pi-error";
	return {
		dir: <span className="text-pi-link">{status.dir}</span>,
		model: <span className="text-pi-link">ant/opus-5-6 [high]</span>,
		context: (
			<span className={contextColor}>
				{compact(status.tokens)}/{compact(WINDOW)} <span className="text-pi-muted">CH 91%</span>
			</span>
		),
		cost: <span className="text-pi-muted">${status.cost.toFixed(2)}</span>,
		speed: <span className={speedColor}>{speed === undefined ? "--" : speed < 100 ? speed.toFixed(1) : Math.round(speed)} tok/s</span>,
		branch: <span className="text-pi-link">{status.branch}</span>,
		changes: <span className="text-pi-warning">[{status.changed}]</span>,
		sync: <span className="text-pi-warning">↑{status.ahead} ↓0</span>,
		pr: (
			<span className="text-pi-heading">
				PR #{status.pr} <CheckIcon className="inline size-3.5 text-pi-success" aria-label="checks passed" />
			</span>
		),
	};
}

export const Separator = () => <span aria-hidden="true" className="mx-2 inline-block h-[1.1em] w-px bg-border align-middle" />;

export function StatusLine({ status }: { status: Status }) {
	const s = statusSegments(status);
	return (
		<div className="overflow-hidden font-mono text-[13px] leading-relaxed whitespace-nowrap">
			<div className="truncate">
				{s.dir}
				<Separator />
				{s.model}
				<Separator />
				{s.context}
				<Separator />
				{s.cost}
				<Separator />
				{s.speed}
			</div>
			<div className="truncate">
				{s.branch} {s.changes} {s.sync}
				<Separator />
				{s.pr}
			</div>
		</div>
	);
}

/** pi's built-in footer, for comparison. */
export function BuiltInFooter() {
	return (
		<div className="overflow-hidden font-mono text-[13px] leading-relaxed whitespace-nowrap text-pi-muted">
			<div className="truncate">~/shop (fix/checkout-401)</div>
			<div className="flex justify-between gap-4">
				<span className="truncate">↑1.2k ↓840 R31k CH91.0% $0.041 1.2%/1.0M (auto)</span>
				<span className="hidden sm:inline">claude-opus-5-6 • high</span>
			</div>
		</div>
	);
}
