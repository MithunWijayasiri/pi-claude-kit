import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SOURCE } from "@/lib/kit";
import { CopyLine } from "./CopyLine";

interface Props {
	extensions: string[];
	themes: string[];
}

export default function Install({ extensions, themes }: Props) {
	const all = [...extensions, ...themes];
	const [picked, setPicked] = useState(all);
	const complete = picked.length === all.length;

	const toggle = (name: string, on: boolean) => setPicked(on ? [...picked, name] : picked.filter((other) => other !== name));

	// pi loads everything of a type that has no filter, so full types stay out.
	const filter = (names: string[], toPath: (name: string) => string) => {
		const chosen = names.filter((name) => picked.includes(name));
		return chosen.length === names.length ? undefined : chosen.map(toPath);
	};
	const entry = {
		source: SOURCE,
		extensions: filter(extensions, (name) => `extensions/${name}.ts`),
		themes: filter(themes, (name) => `themes/${name}.json`),
	};

	const group = (label: string, names: string[]) => (
		<fieldset>
			<legend className="mb-2 text-lg font-bold">{label}</legend>
			{names.map((name) => (
				<label key={name} className="-ml-2 flex items-center gap-3 rounded-md px-2 py-1.5 font-mono text-sm hover:bg-accent">
					<Checkbox checked={picked.includes(name)} onCheckedChange={(on) => toggle(name, on === true)} />
					{name}
				</label>
			))}
		</fieldset>
	);

	return (
		<MotionConfig reducedMotion="user">
			<div className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-14">
				<div>
					<div className="grid grid-cols-2 gap-6">
						{group("Extensions", extensions)}
						{group("Themes", themes)}
					</div>
					<Button variant="outline" className="mt-5" onClick={() => setPicked(complete ? [] : all)}>
						{complete ? "Clear all" : "Select all"}
					</Button>
				</div>
				<div className="min-w-0 lg:min-h-[27rem]">
					{picked.length === 0 ? (
						<p className="text-lg">Pick at least one extension or theme.</p>
					) : (
						<>
							<p className="mb-3 text-lg">Run this in your terminal:</p>
							<CopyLine text={`pi install ${SOURCE}`} />
							<p className="mt-3 text-muted-foreground">
								Coming soon to npm as <code className="text-sm">pi install npm:pi-kit</code>.
							</p>
							<AnimatePresence initial={false}>
								{!complete && (
									<motion.div
										initial={{ height: 0, opacity: 0 }}
										animate={{ height: "auto", opacity: 1 }}
										exit={{ height: 0, opacity: 0 }}
										className="overflow-hidden"
									>
										<p className="mt-7 mb-3 text-lg">
											Then replace its entry under <code className="text-base">packages</code> in{" "}
											<code className="text-base">~/.pi/agent/settings.json</code> with:
										</p>
										<CopyLine text={JSON.stringify(entry, null, 2)} />
									</motion.div>
								)}
							</AnimatePresence>
						</>
					)}
				</div>
			</div>
		</MotionConfig>
	);
}
