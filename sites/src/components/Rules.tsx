import { cn } from "cn";
import { CheckIcon, FileIcon } from "lucide-react";
import { LayoutGroup, MotionConfig, motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { $kit, useShared } from "@/lib/kit";
import { ToolBlock } from "./ToolBlock";

const RULES = [
	{ name: "payments.md", glob: "src/**/*.ts", body: "Read keys with getKey(), never process.env." },
	{ name: "tests.md", glob: "tests/**/*.{ts,tsx}", body: "Use role locators. No fixed waits." },
];

const FILES = [
	{ path: "src/checkout.ts", rule: "payments.md", text: 'const key = getKey("PAYMENT_KEY");' },
	{ path: "src/cart.ts", rule: "payments.md", text: "export const total = sum(items);" },
	{ path: "tests/checkout.spec.ts", rule: "tests.md", text: 'test("pays with a saved card", async () => {' },
	{ path: "README.md", rule: undefined, text: "# shop" },
];

const Chip = ({ name }: { name: string }) => (
	<motion.span
		layoutId={name}
		transition={{ type: "spring", stiffness: 260, damping: 26 }}
		className="relative z-10 inline-block rounded-md bg-pi-rule px-2 py-0.5 font-mono text-[13px] font-bold text-background"
	>
		{name}
	</motion.span>
);

export default function Rules() {
	const kit = useShared($kit);
	const [open, setOpen] = useState<{ path: string; delivered?: string }>();
	const [delivered, setDelivered] = useState<string[]>([]);

	const file = FILES.find(({ path }) => path === open?.path);
	const rule = kit ? RULES.find(({ name }) => name === open?.delivered) : undefined;

	const read = (path: string, match?: string) => {
		const fresh = kit && match && !delivered.includes(match) ? match : undefined;
		setOpen({ path, delivered: fresh });
		if (fresh) setDelivered([...delivered, fresh]);
	};
	const compact = () => {
		setOpen(undefined);
		setDelivered([]);
	};

	return (
		<MotionConfig reducedMotion="user">
			<LayoutGroup>
				<div className="grid gap-8 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] lg:gap-14">
					<div>
						<p className="mb-2 text-muted-foreground">Have pi read a file:</p>
						<ul className="-ml-2">
							{FILES.map(({ path, rule: match }) => (
								<li key={path}>
									<button
										type="button"
										aria-pressed={open?.path === path}
										onClick={() => read(path, match)}
										className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-mono text-sm hover:bg-accent focus-visible:outline-2 aria-pressed:bg-accent"
									>
										<FileIcon className="size-4 shrink-0 text-muted-foreground" />
										{path}
									</button>
								</li>
							))}
						</ul>
					</div>

					<div className="grid content-start gap-6">
						<div className="min-h-[9.5rem]" aria-live="polite">
							{file ? (
								<ToolBlock call={`read ${file.path}`}>
									{file.text}
									{rule && (
										<span className="mt-3 block text-pi-text">
											<Chip name={rule.name} /> applies to `{file.path}`. Follow it:
											<span className="mt-1 block">{rule.body}</span>
										</span>
									)}
									{!rule && (
										<span className="mt-3 block font-sans text-sm text-muted-foreground">
											{!kit
												? "No rule arrives. pi doesn't read .claude/rules by itself."
												: !file.rule
													? "No rule matches this file."
													: delivered.includes(file.rule)
														? `${file.rule} is already in this session, so it isn't sent twice.`
														: `Read the file again to get ${file.rule}.`}
										</span>
									)}
								</ToolBlock>
							) : (
								<p className="rounded-md border border-dashed px-3 py-2 text-muted-foreground">The result of the read shows up here.</p>
							)}
						</div>
						<div className={cn("transition-opacity", !kit && "opacity-60")}>
							<div className="flex min-h-8 items-center justify-between gap-4">
								<p className="font-mono text-sm text-muted-foreground">.claude/rules/</p>
								{kit && delivered.length > 0 && (
									<Button variant="outline" size="sm" className="font-mono" onClick={compact}>
										/compact
									</Button>
								)}
							</div>
							<ul className="mt-1 divide-y border-y">
								{RULES.map(({ name, glob }) => (
									<li key={name} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 py-2">
										<span className="w-28">
											{rule?.name === name ? <span className="font-mono text-[13px] text-muted-foreground">{name}</span> : <Chip name={name} />}
										</span>
										<code className="text-sm text-muted-foreground">{glob}</code>
										{kit && delivered.includes(name) && (
											<span className="ml-auto flex items-center gap-1 text-sm">
												<CheckIcon className="size-4 text-pi-success" /> Sent
											</span>
										)}
									</li>
								))}
							</ul>
						</div>
					</div>
				</div>
			</LayoutGroup>
		</MotionConfig>
	);
}
