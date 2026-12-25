import piDark from "../data/pi-dark.json";

interface PiTheme {
	name: string;
	vars: Record<string, string>;
	colors: Record<string, string>;
	export: { pageBg: string; cardBg: string };
}

const files = import.meta.glob<PiTheme>("../../../themes/*.json", { eager: true, import: "default" });
const kitThemes = Object.values(files);

export const themeNames = kitThemes.map((theme) => theme.name);

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

function toCss(theme: PiTheme): string {
	const tokens = { ...theme.colors, pageBg: theme.export.pageBg, cardBg: theme.export.cardBg };
	const lines = Object.entries(tokens).map(([key, value]) => `--pi-${kebab(key)}:${theme.vars[value] ?? value}`);
	return `[data-theme="${theme.name}"]{${lines.join(";")}}`;
}

/** One rule per theme. `pi-dark` is pi's own default, shown while the kit is off. */
export const themeCss = [piDark, ...kitThemes].map(toCss).join("\n");
