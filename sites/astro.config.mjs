import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
	site: "https://mithunwijayasiri.github.io",
	base: "/pi-kit",
	integrations: [react()],
	vite: { plugins: [tailwindcss()] },
});
