import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useRef } from "react";
import { Switch } from "@/components/ui/switch";
import { $heroVisible, $kit, $theme, setKit, setTheme, useShared } from "@/lib/kit";

export default function HeaderControls({ themes }: { themes: string[] }) {
	const kit = useShared($kit);
	const theme = useShared($theme);
	const heroVisible = useShared($heroVisible);
	const switchRef = useRef<HTMLButtonElement>(null);

	return (
		<div className="flex flex-1 items-center justify-between gap-4">
			<MotionConfig reducedMotion="user">
				<AnimatePresence initial={false}>
					{!heroVisible && (
						<motion.div
							initial={{ opacity: 0, y: -12 }}
							animate={{ opacity: 1, y: 0 }}
							exit={{ opacity: 0, y: -12 }}
							className="flex items-center text-2xl leading-none font-extrabold"
						>
							<a href="#top" aria-label="Back to top">
								pi
							</a>
							<Switch
								ref={switchRef}
								size="hero"
								className="mx-1 mt-1"
								aria-label="Use pi-kit"
								checked={kit}
								onCheckedChange={(on) => setKit(on, switchRef.current)}
							/>
							<span aria-hidden="true">kit</span>
						</motion.div>
					)}
				</AnimatePresence>
			</MotionConfig>
			<div className="ml-auto flex items-center gap-1" role="group" aria-label="Theme">
				{themes.map((name) => (
					<button
						key={name}
						type="button"
						title={name}
						aria-label={name}
						aria-pressed={kit && theme === name}
						data-theme={name}
						onClick={(event) => setTheme(name, event.currentTarget)}
						className="group grid size-8 place-items-center rounded-md outline-offset-0 focus-visible:outline-2"
					>
						<span className="grid size-5 grid-cols-2 overflow-hidden rounded-sm ring-1 ring-pi-muted transition-transform group-hover:scale-125 group-aria-pressed:ring-2 group-aria-pressed:ring-pi-text">
							<span className="bg-pi-accent" />
							<span className="bg-pi-code" />
							<span className="bg-pi-success" />
							<span className="bg-pi-user-bg" />
						</span>
					</button>
				))}
			</div>
		</div>
	);
}
