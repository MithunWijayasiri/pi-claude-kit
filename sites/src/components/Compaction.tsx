import { cn } from "cn";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { $kit, useShared } from "@/lib/kit";

const MESSAGES = [
	{ who: "you", text: "Checkout returns 401. Fix it." },
	{ who: "pi", text: "read src/checkout.ts, read .env.example" },
	{ who: "you", text: "Don't touch the API client." },
	{ who: "pi", text: "edit src/checkout.ts" },
	{ who: "pi", text: "bash npm test: 1 failed, TypeError in cart.spec.ts" },
	{ who: "you", text: "That test needs the new key name too." },
	{ who: "pi", text: "edit tests/cart.spec.ts, all tests pass" },
	{ who: "you", text: "Now add a changelog entry." },
];

const BUILT_IN = ["Goal", "Constraints & Preferences", "Progress", "Key Decisions", "Next Steps", "Critical Context"];

const WITH_KIT = [
	["Primary Request and Intent", "Fix the 401 at checkout, then add a changelog entry."],
	["Constraints & Preferences", "Don't touch the API client."],
	["Key Technical Concepts", "Payment keys, getKey()."],
	["Files and Code", "src/checkout.ts, tests/cart.spec.ts"],
	["Errors and Fixes", "TypeError in cart.spec.ts, fixed with the new key name."],
	["Problem Solving", "The variable was named PAYMENT_KEY."],
	["All User Messages", "All four, close to word for word, in order."],
	["Pending Tasks", "Changelog entry."],
	["Current Work", "Tests pass. Nothing half-edited."],
	["Next Step", "“Now add a changelog entry.”"],
];

export default function Compaction() {
	const kit = useShared($kit);
	const [compacted, setCompacted] = useState(false);
	const summary = kit ? WITH_KIT : BUILT_IN.map((heading) => [heading, ""]);

	return (
		<MotionConfig reducedMotion="user">
			<div className="flex items-center gap-4">
				<Button className={cn("h-10 px-4 text-base", !compacted && "font-mono")} onClick={() => setCompacted(!compacted)}>
					{compacted ? "Start over" : "/compact"}
				</Button>
				<div className="h-3 flex-1 overflow-hidden rounded-sm bg-card" aria-hidden="true">
					<motion.div
						className={cn("h-full origin-left", compacted ? "bg-pi-success" : "bg-pi-error")}
						initial={false}
						animate={{ scaleX: compacted ? 0.12 : 0.92 }}
						transition={{ type: "spring", stiffness: 90, damping: 18, delay: compacted ? 0.35 : 0 }}
					/>
				</div>
			</div>
			<div className="mt-6 min-h-[33rem] sm:min-h-[24rem]" aria-live="polite">
				<AnimatePresence mode="wait" initial={false}>
					{compacted ? (
						<motion.dl key={`summary-${kit}`} exit={{ opacity: 0 }} className="grid gap-x-10 gap-y-4 sm:grid-cols-2">
							{summary.map(([heading, body], i) => (
								<motion.div
									key={heading}
									initial={{ opacity: 0, scaleY: 0.2 }}
									animate={{ opacity: 1, scaleY: 1 }}
									transition={{ delay: i * 0.05, type: "spring", stiffness: 300, damping: 26 }}
									className="origin-top"
								>
									<dt className="font-mono font-bold text-pi-heading">## {heading}</dt>
									<dd className="mt-0.5 text-muted-foreground">{body}</dd>
								</motion.div>
							))}
						</motion.dl>
					) : (
						<motion.ul key="messages" className="grid gap-2">
							{MESSAGES.map(({ who, text }, i) => (
								<motion.li
									key={text}
									initial={{ opacity: 0 }}
									animate={{ opacity: 1, transition: { delay: i * 0.03 } }}
									exit={{ opacity: 0, y: -44 * i, scaleY: 0.3, transition: { duration: 0.35, ease: [0.5, 0, 0.8, 0.4] } }}
									className={cn(
										"max-w-[46rem] rounded-md px-3 py-2 font-mono text-[13px]",
										who === "you" ? "bg-pi-user-bg text-pi-user" : "bg-card text-muted-foreground",
									)}
								>
									<span className="sr-only">{who}: </span>
									{text}
								</motion.li>
							))}
						</motion.ul>
					)}
				</AnimatePresence>
			</div>
		</MotionConfig>
	);
}
