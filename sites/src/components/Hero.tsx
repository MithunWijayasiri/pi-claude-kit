import { useInView } from "motion/react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { $heroVisible, $kit, prefersReducedMotion, setKit, SOURCE, useShared } from "@/lib/kit";
import { CopyLine } from "./CopyLine";
import { Session } from "./Session";

const AUTO_FLIP_DELAY_MS = 1600;
const REACH_PX = 220;

export default function Hero() {
	const kit = useShared($kit);
	const switchRef = useRef<HTMLButtonElement>(null);
	const wordmark = useRef<HTMLHeadingElement>(null);
	const inView = useInView(wordmark, { initial: true });
	// Only the very first run flips the switch by itself.
	const [introPending, setIntroPending] = useState(true);
	const [introDone, setIntroDone] = useState(false);

	useEffect(() => $heroVisible.set(inView), [inView]);

	useEffect(() => {
		if (!prefersReducedMotion()) return;
		setIntroPending(false);
		setKit(true, null);
	}, []);

	useEffect(() => {
		if (kit) setIntroPending(false);
		if (kit || !introPending || !introDone || !inView) return;
		const timer = setTimeout(() => setKit(true, switchRef.current), AUTO_FLIP_DELAY_MS);
		return () => clearTimeout(timer);
	}, [kit, introPending, introDone, inView]);

	const lean = (event: PointerEvent) => {
		for (const glyph of wordmark.current!.querySelectorAll<HTMLElement>(".glyph")) {
			const box = glyph.getBoundingClientRect();
			const distance = Math.hypot(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2);
			glyph.style.setProperty("--near", String(Math.max(0, 1 - distance / REACH_PX)));
		}
	};
	const settle = () => {
		for (const glyph of wordmark.current!.querySelectorAll<HTMLElement>(".glyph")) glyph.style.removeProperty("--near");
	};
	const glyphs = (text: string) => [...text].map((char, i) => <span key={i} className="glyph">{char}</span>);

	return (
		<div className="grid grid-cols-1 items-center gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
			<div>
				<h1
					ref={wordmark}
					onPointerMove={lean}
					onPointerLeave={settle}
					className="flex items-center text-[clamp(3.6rem,21.5vw,9.5rem)] leading-none whitespace-nowrap select-none lg:text-[clamp(5.4rem,9vw,8.1rem)]"
				>
					<span className="sr-only">pi-kit</span>
					<span aria-hidden="true">{glyphs("pi")}</span>
					<Switch
						ref={switchRef}
						size="hero"
						className="mx-[.07em] mt-[.12em]"
						aria-label="Use pi-kit"
						checked={kit}
						onCheckedChange={(on) => {
							setIntroPending(false);
							setKit(on, switchRef.current);
						}}
					/>
					<span aria-hidden="true">{glyphs("kit")}</span>
				</h1>
				<p className="mt-8 max-w-[34ch] text-xl leading-snug sm:text-2xl">
					Six extensions and four themes for <a className="prose-link" href="https://pi.dev">pi</a>. Flip the switch to run the
					same prompt with and without them.
				</p>
				<CopyLine className="mt-8" text={`pi install ${SOURCE}`} />
			</div>
			<Session key={String(kit)} kit={kit} onFinished={() => setIntroDone(true)} onReplay={() => setIntroPending(false)} />
		</div>
	);
}
