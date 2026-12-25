import { useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { $kit, prefersReducedMotion, useShared } from "@/lib/kit";
import { BuiltInFooter, type SegmentId, Separator, statusSegments } from "./Footers";

const EXPLAIN: Record<SegmentId, string> = {
	dir: "The directory pi is running in.",
	model: "Provider, model and thinking level. The anthropic provider is shortened to ant.",
	context:
		"Tokens in context out of the model's window. Green under 50%, yellow under 70%, red above. CH is the share of the last prompt read from cache.",
	cost: "What this session has cost so far, including summaries.",
	speed: "Average output tokens per second over the session, updated while a reply streams.",
	branch: "The current git branch. Outside a repository this whole line disappears.",
	changes: "Changed files in the working tree. Added and deleted files are counted separately when there are any.",
	sync: "Commits ahead of and behind the upstream branch, as of the last fetch.",
	pr: "The branch's pull request and whether its checks pass. Needs the gh CLI.",
};

const LINES: SegmentId[][] = [
	["dir", "model", "context", "cost", "speed"],
	["branch", "changes", "sync", "pr"],
];

export default function StatusExplorer() {
	const kit = useShared($kit);
	const [active, setActive] = useState<SegmentId>("context");
	const [speed, setSpeed] = useState(61.3);
	const box = useRef<HTMLDivElement>(null);
	const inView = useInView(box);

	useEffect(() => {
		if (!inView || prefersReducedMotion()) return;
		const timer = setInterval(() => setSpeed(58 + Math.random() * 8), 1200);
		return () => clearInterval(timer);
	}, [inView]);

	const segments = statusSegments({
		dir: "shop",
		tokens: 412_000,
		cost: 1.87,
		speed,
		branch: "fix/checkout-401",
		changed: 3,
		ahead: 2,
		pr: 12,
	});

	return (
		<div ref={box}>
			<div className="rounded-xl border bg-card px-4 py-5 sm:px-8 sm:py-7">
				{kit ? (
					<div className="space-y-1 font-mono text-base sm:text-lg">
						{LINES.map((ids, line) => (
							<div key={line} className="-mx-1.5 flex flex-wrap items-center gap-y-1">
								{ids.map((id, i) => (
									<span key={id} className="flex items-center">
										{((line === 0 && i > 0) || id === "pr") && <span className="hidden sm:inline"><Separator /></span>}
										<button
											type="button"
											aria-pressed={active === id}
											onClick={() => setActive(id)}
											onPointerEnter={() => setActive(id)}
											onFocus={() => setActive(id)}
											className="rounded-sm px-1.5 py-1 tabular-nums focus-visible:outline-2 aria-pressed:bg-accent"
										>
											{segments[id]}
										</button>
									</span>
								))}
							</div>
						))}
					</div>
				) : (
					<BuiltInFooter />
				)}
			</div>
			<p className="mt-4 min-h-[5.5rem] max-w-[62ch] text-lg leading-snug sm:min-h-14" aria-live="polite">
				{kit ? EXPLAIN[active] : "This is pi's built-in footer. Turn the kit on to replace it."}
			</p>
		</div>
	);
}
