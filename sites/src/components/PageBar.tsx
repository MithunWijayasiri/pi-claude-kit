import { AnimatePresence, MotionConfig, motion, useMotionValueEvent, useScroll, useVelocity } from "motion/react";
import { useRef, useState } from "react";
import { $heroVisible, $kit, useShared } from "@/lib/kit";
import { StatusLine, WINDOW } from "./Footers";

const UPDATE_MS = 120;

/** The kit's status line, driven by scrolling: position fills the context, velocity sets the speed. */
export default function PageBar() {
	const kit = useShared($kit);
	const heroVisible = useShared($heroVisible);
	const { scrollY, scrollYProgress } = useScroll();
	const velocity = useVelocity(scrollY);
	const [progress, setProgress] = useState(0);
	const [speed, setSpeed] = useState<number>();
	const lastUpdate = useRef(0);

	useMotionValueEvent(scrollYProgress, "change", setProgress);
	useMotionValueEvent(velocity, "change", (value) => {
		const pace = Math.abs(value) / 20;
		const now = performance.now();
		if (pace >= 1 && now - lastUpdate.current < UPDATE_MS) return;
		lastUpdate.current = now;
		setSpeed(pace < 1 ? undefined : Math.min(pace, 240));
	});

	return (
		<MotionConfig reducedMotion="user">
			<AnimatePresence>
				{kit && !heroVisible && (
					<motion.div
						aria-hidden="true"
						initial={{ y: "100%" }}
						animate={{ y: 0 }}
						exit={{ y: "100%" }}
						transition={{ type: "spring", stiffness: 320, damping: 34 }}
						className="fixed inset-x-0 bottom-0 z-40 hidden border-t bg-card px-6 py-2 tabular-nums md:block"
					>
						<StatusLine
							status={{
								dir: "pi-kit",
								tokens: Math.round(progress * WINDOW * 0.96),
								cost: progress * 1.2,
								speed,
								branch: "feat/reading",
								changed: 1,
								ahead: 1,
								pr: 7,
							}}
						/>
					</motion.div>
				)}
			</AnimatePresence>
		</MotionConfig>
	);
}
