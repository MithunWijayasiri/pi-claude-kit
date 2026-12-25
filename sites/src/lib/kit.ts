import { useStore } from "@nanostores/react";
import { atom, type WritableAtom } from "nanostores";
import { flushSync } from "react-dom";

export const DEFAULT_THEME = "amber-dusk";
export const REPO = "https://github.com/MithunWijayasiri/pi-kit";
export const SOURCE = "git:github.com/MithunWijayasiri/pi-kit";

export const $kit = atom(false);
export const $theme = atom(DEFAULT_THEME);
/** False once the hero switch scrolls away: the header then shows its own. */
export const $heroVisible = atom(true);

/**
 * Islands hydrate as they scroll into view, often after a store has changed. Starting from the
 * server's value keeps that hydration consistent.
 */
export const useShared = <T,>(store: WritableAtom<T>): T => useStore(store, { ssr: "initial" }) as T;

export const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function commit(change: () => void) {
	flushSync(change);
	const root = document.documentElement;
	root.dataset.kit = $kit.get() ? "on" : "off";
	root.dataset.theme = $kit.get() ? $theme.get() : "pi-dark";
}

function wash(origin: Element | null, change: () => void) {
	if (!origin || !document.startViewTransition || prefersReducedMotion()) {
		commit(change);
		return;
	}
	const box = origin.getBoundingClientRect();
	const x = box.left + box.width / 2;
	const y = box.top + box.height / 2;
	const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
	const { style } = document.documentElement;
	style.setProperty("--wash-x", `${x}px`);
	style.setProperty("--wash-y", `${y}px`);
	style.setProperty("--wash-r", `${radius}px`);
	document.startViewTransition(() => commit(change));
}

/** `origin` is the element the color spreads from. Null switches without animating. */
export function setKit(on: boolean, origin: Element | null) {
	wash(origin, () => $kit.set(on));
}

/** Themes are part of the kit, so picking one turns it on. */
export function setTheme(name: string, origin: Element | null) {
	wash(origin, () => {
		$theme.set(name);
		$kit.set(true);
	});
}
