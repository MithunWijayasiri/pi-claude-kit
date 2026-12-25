import { $kit, $theme, setTheme, useShared } from "@/lib/kit";

export default function Themes({ themes }: { themes: string[] }) {
	const kit = useShared($kit);
	const theme = useShared($theme);

	return (
		<div className="flex flex-col gap-3 md:h-[23rem] md:flex-row">
			{themes.map((name) => (
				<button
					key={name}
					type="button"
					data-theme={name}
					aria-label={name}
					aria-pressed={kit && theme === name}
					onClick={(event) => setTheme(name, event.currentTarget)}
					className="flex min-w-0 flex-col overflow-hidden rounded-xl border-2 border-pi-muted/40 bg-pi-page p-5 text-left text-pi-text transition-[flex-grow] duration-500 ease-out focus-visible:outline-2 aria-pressed:border-pi-accent md:flex-[1_1_0] md:hover:flex-[2.2_1_0] md:focus-visible:flex-[2.2_1_0] md:aria-pressed:flex-[2.2_1_0]"
				>
					<span className="block font-mono text-lg font-bold whitespace-nowrap text-pi-accent">{name}</span>
					<span className="mt-4 block w-[25rem] max-w-full space-y-2 font-mono text-[13px] leading-relaxed whitespace-nowrap md:max-w-none">
						<span className="block rounded-md bg-pi-user-bg px-3 py-2 text-pi-user">Rename the key</span>
						<span className="block rounded-md bg-pi-ok-bg px-3 py-2">
							<span className="block text-pi-tool">
								<b>edit</b> src/checkout.ts
							</span>
							<span className="block text-pi-error">- process.env.PAY_KEY</span>
							<span className="block text-pi-success">+ getKey("PAYMENT_KEY")</span>
						</span>
						<span className="block rounded-md bg-pi-error-bg px-3 py-2">
							<span className="block text-pi-tool">
								<b>read</b> .env
							</span>
							<span className="block text-pi-output">env-guard: blocked</span>
						</span>
						<span className="block px-3 pt-1">
							<span className="block font-bold text-pi-heading">## Done</span>
							Renamed to <span className="text-pi-code">PAYMENT_KEY</span>, see <span className="text-pi-link underline">the diff</span>
						</span>
					</span>
				</button>
			))}
		</div>
	);
}
