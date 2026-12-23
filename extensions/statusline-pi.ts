// From github.com/luongnv89/pi-extensions (statusline-pi, MIT). Commands: /statusline-pi, /statusline-refresh.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { execFile } from "node:child_process";
import * as path from "node:path";

interface GitInfo {
	branch?: string;
	// Unset until `git status` succeeds, and again when it fails.
	changedFiles?: number;
	addedFiles: number;
	deletedFiles: number;
	// Unset without an upstream branch.
	ahead?: number;
	behind?: number;
	pr?: PrInfo;
}

interface PrInfo {
	number: number;
	checks?: "pass" | "fail" | "pending";
}

// One `statusCheckRollup` item: check runs have `status` + `conclusion`, commit statuses have `state`.
interface PrCheck {
	status?: string;
	conclusion?: string;
	state?: string;
}

interface ResponseSpeedInfo {
	tokensPerSecond?: number;
	outputTokens: number;
	durationMs: number;
	responseCount: number;
	inProgress: boolean;
}

interface ResponseSpeedAggregate {
	totalOutputTokens: number;
	totalDurationMs: number;
	responseCount: number;
}

interface CurrentResponseSpeed {
	outputTokens: number;
	durationMs: number;
	inProgress: boolean;
}

const GIT_REFRESH_MS = 5_000;
const PR_REFRESH_MS = 60_000;
const SPEED_RENDER_THROTTLE_MS = 250;

// Shorter footer names, keyed by provider id. Unlisted providers show in full.
const SHORT_NAMES: Record<string, { provider: string; dropModelPrefix?: string }> = {
	anthropic: { provider: "ant", dropModelPrefix: "claude-" },
};

export default function statuslinePiExtension(pi: ExtensionAPI) {
	let enabled = true;
	let gitInfo: GitInfo = { addedFiles: 0, deletedFiles: 0 };
	let refreshTimer: ReturnType<typeof setInterval> | undefined;
	let lastGitRefresh = 0;
	let lastPrRefresh = 0;
	let lastPrBranch: string | undefined;
	let gitRefreshInFlight = false;
	let queuedRefresh: { forceGit: true; forcePr?: boolean } | undefined;
	let renderRequested: (() => void) | undefined;
	let responseSpeed: ResponseSpeedInfo | undefined;
	let completedResponseSpeed = createEmptyResponseSpeedAggregate();
	let responseStartMs: number | undefined;
	let liveOutputTokenEstimate = 0;
	let lastSpeedRender = 0;

	pi.on("session_start", async (_event, ctx) => {
		if (!ctx.hasUI) return;
		mount(ctx);
	});

	pi.on("session_shutdown", async () => {
		if (refreshTimer) clearInterval(refreshTimer);
		refreshTimer = undefined;
		queuedRefresh = undefined;
		renderRequested = undefined;
		resetResponseSpeed();
	});

	pi.on("model_select", async (_event, _ctx) => {
		resetResponseSpeed();
		requestRender();
	});
	pi.on("thinking_level_select", async (_event, _ctx) => {
		resetResponseSpeed();
		requestRender();
	});
	pi.on("message_start", async (event, _ctx) => {
		if (event.message.role !== "assistant") return;

		responseStartMs = Date.now();
		liveOutputTokenEstimate = 0;
		responseSpeed = getAverageResponseSpeed(completedResponseSpeed, {
			outputTokens: 0,
			durationMs: 0,
			inProgress: true,
		});
		requestRender();
	});
	pi.on("message_update", async (event, _ctx) => {
		if (event.message.role !== "assistant" || responseStartMs === undefined) return;

		const streamEvent = event.assistantMessageEvent;
		if (
			streamEvent.type === "text_delta" ||
			streamEvent.type === "thinking_delta" ||
			streamEvent.type === "toolcall_delta"
		) {
			liveOutputTokenEstimate += estimateTokens(streamEvent.delta);
		}

		const durationMs = Date.now() - responseStartMs;
		responseSpeed = getAverageResponseSpeed(completedResponseSpeed, {
			outputTokens: Math.round(liveOutputTokenEstimate),
			durationMs,
			inProgress: true,
		});
		requestSpeedRender();
	});
	pi.on("message_end", async (event, _ctx) => {
		if (event.message.role !== "assistant") {
			requestRender();
			return;
		}

		const durationMs = responseStartMs === undefined ? 0 : Date.now() - responseStartMs;
		const outputTokens = event.message.usage?.output || estimateAssistantOutputTokens(event.message) || Math.round(liveOutputTokenEstimate);
		if (responseStartMs !== undefined) {
			completedResponseSpeed = addCompletedResponseSpeed(completedResponseSpeed, outputTokens, durationMs);
		}
		responseSpeed = getAverageResponseSpeed(completedResponseSpeed);
		responseStartMs = undefined;
		liveOutputTokenEstimate = 0;
		requestRender();
	});
	pi.on("tool_result", async (_event, ctx) => {
		if (!enabled || !ctx.hasUI) return;
		void refreshGit(ctx.cwd, { forceGit: true }).then(requestRender);
	});

	pi.registerCommand("statusline-pi", {
		description: "Toggle the compact project statusline footer",
		handler: async (_args, ctx) => {
			if (!ctx.hasUI) return;
			enabled = !enabled;

			if (enabled) {
				mount(ctx);
				ctx.ui.notify("statusline-pi enabled", "info");
			} else {
				unmount(ctx);
				ctx.ui.notify("statusline-pi disabled", "info");
			}
		},
	});

	pi.registerCommand("statusline-refresh", {
		description: "Refresh statusline-pi git and PR data",
		handler: async (_args, ctx) => {
			void refreshGit(ctx.cwd, { forceGit: true, forcePr: true }).then(requestRender);
			ctx.ui.notify("statusline-pi refreshed", "info");
		},
	});

	function mount(ctx: ExtensionContext): void {
		if (!enabled || !ctx.hasUI) return;

		void refreshGit(ctx.cwd, { forceGit: true, forcePr: true }).then(requestRender);

		ctx.ui.setFooter((tui, theme, footerData) => {
			const unsubscribeBranch = footerData.onBranchChange(() => {
				void refreshGit(ctx.cwd, { forceGit: true, forcePr: true }).then(() => tui.requestRender());
			});

			renderRequested = () => tui.requestRender();

			return {
				dispose() {
					unsubscribeBranch();
				},
				invalidate() {
					tui.requestRender();
				},
				render(width: number): string[] {
					const usage = getUsage(ctx);
					const model = formatModelName(ctx, pi);
					const dir = path.basename(ctx.cwd) || ctx.cwd;
					const branch = gitInfo.branch ?? footerData.getGitBranch?.();
					const cost = getSessionCost(ctx);
					const segments = [
						theme.fg("mdLink", dir),
						theme.fg("mdLink", model),
						formatContextSection(theme, usage, getCacheHit(ctx)),
						cost > 0 ? theme.fg("muted", `$${cost.toFixed(2)}`) : undefined,
						formatSpeedSection(theme, responseSpeed),
					].filter((segment): segment is string => Boolean(segment));

					const separator = theme.fg("borderMuted", " │ ");
					const statusline = truncateToWidth(segments.join(separator), width);
					// No git line outside a repository.
					const gitLine = branch ? [truncateToWidth(formatGitLine(theme, branch, gitInfo, separator), width)] : [];
					const extensionStatuses = Array.from(footerData.getExtensionStatuses?.().values() ?? []).map((status) =>
						// Each entry must stay one row, or the renderer's row count drifts.
						truncateToWidth(status.replace(/[\r\n\t]+/g, " "), width),
					);

					return [statusline, ...gitLine, ...extensionStatuses];
				},
			};
		});

		if (refreshTimer) clearInterval(refreshTimer);
		refreshTimer = setInterval(() => {
			void refreshGit(ctx.cwd).then(requestRender);
		}, GIT_REFRESH_MS);
	}

	function unmount(ctx: ExtensionContext): void {
		if (refreshTimer) clearInterval(refreshTimer);
		refreshTimer = undefined;
		queuedRefresh = undefined;
		renderRequested = undefined;
		ctx.ui.setFooter(undefined);
	}

	function requestRender(): void {
		renderRequested?.();
	}

	function requestSpeedRender(): void {
		const now = Date.now();
		if (now - lastSpeedRender < SPEED_RENDER_THROTTLE_MS) return;
		lastSpeedRender = now;
		requestRender();
	}

	function resetResponseSpeed(): void {
		responseSpeed = undefined;
		completedResponseSpeed = createEmptyResponseSpeedAggregate();
		responseStartMs = undefined;
		liveOutputTokenEstimate = 0;
		lastSpeedRender = 0;
	}

	async function refreshGit(cwd: string, options: { forceGit?: boolean; forcePr?: boolean } = {}): Promise<void> {
		const now = Date.now();
		if (!options.forceGit && now - lastGitRefresh < GIT_REFRESH_MS) return;
		if (gitRefreshInFlight) {
			if (options.forceGit) queuedRefresh = { forceGit: true, forcePr: options.forcePr || queuedRefresh?.forcePr };
			return;
		}
		gitRefreshInFlight = true;
		lastGitRefresh = now;

		try {
			const previousBranch = gitInfo.branch;
			const branch = (await runGit(cwd, ["branch", "--show-current"])) || (await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]));
			const porcelain = await runGit(cwd, ["status", "--porcelain"]);
			// Against the last fetch: nothing here contacts the remote.
			const divergence = await runGit(cwd, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]);
			const [behind, ahead] = divergence ? divergence.split(/\s+/).map(Number) : [];
		const lines = porcelain ? porcelain.split("\n").filter((line) => line.trim()) : [];
		const changedFiles = porcelain === undefined ? undefined : lines.length;

		let addedFiles = 0;
		let deletedFiles = 0;
		for (const line of lines) {
			const status = line.slice(0, 2);
			const index = status[0];
			const worktree = status[1];
			if (status === "??" || index === "A" || index === "R" || index === "C") addedFiles++;
			if (worktree === "D" || (index === "D" && worktree !== "D")) deletedFiles++;
		}

			gitInfo = {
				...gitInfo,
				branch: branch || previousBranch,
			changedFiles,
			addedFiles,
			deletedFiles,
			ahead,
			behind,
		};

		if (previousBranch !== gitInfo.branch) {
			lastPrBranch = undefined;
			lastPrRefresh = 0;
			gitInfo.pr = undefined;
		}

			await refreshPr(cwd, options.forcePr);
		} finally {
			gitRefreshInFlight = false;
		}

		if (queuedRefresh) {
			const queued = queuedRefresh;
			queuedRefresh = undefined;
			await refreshGit(cwd, queued);
		}
	}

	async function refreshPr(cwd: string, force = false): Promise<void> {
		if (!gitInfo.branch) return;

		const now = Date.now();
		if (!force && lastPrBranch === gitInfo.branch && now - lastPrRefresh < PR_REFRESH_MS) return;

		lastPrBranch = gitInfo.branch;
		lastPrRefresh = now;

		const output = await runCmd("gh", ["pr", "view", "--json", "number,statusCheckRollup"], cwd, 5_000);
		if (!output) {
			gitInfo.pr = undefined;
			return;
		}
		const view = JSON.parse(output) as { number: number; statusCheckRollup: PrCheck[] | null };
		gitInfo.pr = { number: view.number, checks: summarizeChecks(view.statusCheckRollup ?? []) };
	}
}

function runGit(cwd: string, args: string[]): Promise<string | undefined> {
	// Without the flag, `git status` takes index.lock and can collide with the user's git commands.
	return runCmd("git", ["--no-optional-locks", ...args], cwd, 2_000);
}

// Async spawn; undefined on any failure.
function runCmd(file: string, args: string[], cwd: string, timeoutMs: number): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile(file, args, { cwd, encoding: "utf8", timeout: timeoutMs }, (error, stdout) => {
			if (error) {
				resolve(undefined);
				return;
			}
			resolve(String(stdout ?? "").trim());
		});
	});
}

function getUsage(ctx: ExtensionContext): {
	contextWindow: number;
	usedTokens?: number;
	usedRatio: number;
} {
	const contextWindow = ctx.model?.contextWindow ?? 0;
	// null after compaction, until the next reply reports usage.
	const usedTokens = ctx.getContextUsage?.()?.tokens ?? undefined;
	const usedRatio = contextWindow > 0 ? Math.min(1, (usedTokens ?? 0) / contextWindow) : 0;

	return {
		contextWindow,
		usedTokens,
		usedRatio,
	};
}

const FAILED_CHECKS = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const PENDING_CHECKS = new Set(["PENDING", "EXPECTED", "STALE"]);

function summarizeChecks(checks: PrCheck[]): PrInfo["checks"] {
	if (checks.length === 0) return undefined;
	const outcomes = checks.map(
		(check) => check.state ?? (check.status === "COMPLETED" ? check.conclusion : "PENDING") ?? "PENDING",
	);
	if (outcomes.some((outcome) => FAILED_CHECKS.has(outcome))) return "fail";
	return outcomes.some((outcome) => PENDING_CHECKS.has(outcome)) ? "pending" : "pass";
}

const CHECK_MARKS = {
	pass: ["success", "✓"],
	fail: ["error", "✗"],
	pending: ["warning", "…"],
} as const;

function formatGitLine(
	theme: ExtensionContext["ui"]["theme"],
	branch: string,
	gitInfo: GitInfo,
	separator: string,
): string {
	const branchText = theme.fg("mdLink", branch);
	const { changedFiles } = gitInfo;
	const changesColor = changedFiles ? "warning" : "dim";
	const hasAdded = gitInfo.addedFiles > 0;
	const hasDeleted = gitInfo.deletedFiles > 0;
	let changesText: string;
	if (hasAdded || hasDeleted) {
		const plus = hasAdded ? `+${gitInfo.addedFiles}` : "";
		const minus = hasDeleted ? `-${gitInfo.deletedFiles}` : "";
		const sep = plus && minus ? "/" : "";
		const total = `${changedFiles} file${changedFiles === 1 ? "" : "s"}`;
		changesText = theme.fg(changesColor, `[${total}, ${plus}${sep}${minus}]`);
	} else {
		changesText = theme.fg(changesColor, `[${changedFiles ?? "?"}]`);
	}
	const { ahead, behind, pr } = gitInfo;
	const syncText =
		ahead === undefined || behind === undefined
			? ""
			: ` ${theme.fg(ahead || behind ? "warning" : "dim", `↑${ahead} ↓${behind}`)}`;
	const localText = `${branchText} ${changesText}${syncText}`;
	if (!pr) return localText;

	const mark = pr.checks ? ` ${theme.fg(CHECK_MARKS[pr.checks][0], CHECK_MARKS[pr.checks][1])}` : "";
	return `${localText}${separator}${theme.fg("mdHeading", `PR #${pr.number}`)}${mark}`;
}

function formatContextSection(
	theme: ExtensionContext["ui"]["theme"],
	usage: ReturnType<typeof getUsage>,
	cacheHit?: number,
): string {
	const used = usage.usedTokens === undefined ? "?" : compactNumber(usage.usedTokens);
	const context = theme.fg(getContextColor(usage), `${used}/${compactNumber(usage.contextWindow)}`);
	return cacheHit === undefined ? context : `${context} ${theme.fg("muted", `CH ${Math.round(cacheHit)}%`)}`;
}

// Share of the latest prompt read from cache. Hidden for models that never report
// caching, so their missing data does not read as 0%.
function getCacheHit(ctx: ExtensionContext): number | undefined {
	const replies = ctx.sessionManager.getBranch().flatMap((entry) => {
		if (entry.type !== "message" || entry.message.role !== "assistant") return [];
		const { input, cacheRead, cacheWrite } = entry.message.usage;
		// Aborted and failed replies carry no usage.
		return input + cacheRead + cacheWrite > 0 ? [entry.message] : [];
	});
	const latest = replies[replies.length - 1];
	if (!latest) return undefined;

	const reportsCache = replies.some(
		(reply) =>
			reply.provider === latest.provider &&
			reply.model === latest.model &&
			reply.usage.cacheRead + reply.usage.cacheWrite > 0,
	);
	if (!reportsCache) return undefined;

	const { input, cacheRead, cacheWrite } = latest.usage;
	return (cacheRead / (input + cacheRead + cacheWrite)) * 100;
}

// Counts what pi's own total does: replies, tool results, summaries and usage entries.
function getSessionCost(ctx: ExtensionContext): number {
	let cost = 0;
	for (const entry of ctx.sessionManager.getEntries()) {
		const source = (entry.type === "message" ? entry.message : entry) as { usage?: { cost?: { total?: number } } };
		cost += source.usage?.cost?.total ?? 0;
	}
	return cost;
}

function compactNumber(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(0)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
	return n.toString();
}

function formatSpeedSection(theme: ExtensionContext["ui"]["theme"], speed: ResponseSpeedInfo | undefined): string {
	if (!speed) return theme.fg("dim", "-- tok/s");

	const speedText = speed.tokensPerSecond === undefined ? "--" : formatTokensPerSecond(speed.tokensPerSecond);
	const suffix = speed.inProgress ? "…" : "";
	return theme.fg(getSpeedColor(speed), `${speedText} tok/s${suffix}`);
}

function getContextColor(usage: ReturnType<typeof getUsage>): "success" | "warning" | "error" | "dim" {
	if (usage.usedTokens === undefined) return "dim";
	const ratio = usage.usedRatio;
	if (ratio < 0.5) return "success";
	if (ratio < 0.7) return "warning";
	return "error";
}

function getSpeedColor(speed: ResponseSpeedInfo): "success" | "warning" | "error" | "dim" {
	const tokensPerSecond = speed.tokensPerSecond;
	if (tokensPerSecond === undefined || tokensPerSecond <= 0) return "dim";
	if (tokensPerSecond >= 20) return "success";
	if (tokensPerSecond >= 5) return "warning";
	return "error";
}

function formatTokensPerSecond(tokensPerSecond: number): string {
	if (tokensPerSecond < 100) return tokensPerSecond.toFixed(1);
	return Math.round(tokensPerSecond).toString();
}

function calculateTokensPerSecond(tokens: number, durationMs: number): number | undefined {
	if (tokens <= 0 || durationMs <= 0) return undefined;
	return tokens / (durationMs / 1000);
}

function createEmptyResponseSpeedAggregate(): ResponseSpeedAggregate {
	return {
		totalOutputTokens: 0,
		totalDurationMs: 0,
		responseCount: 0,
	};
}

function addCompletedResponseSpeed(
	aggregate: ResponseSpeedAggregate,
	outputTokens: number,
	durationMs: number,
): ResponseSpeedAggregate {
	if (outputTokens <= 0 || durationMs <= 0) return aggregate;

	return {
		totalOutputTokens: aggregate.totalOutputTokens + outputTokens,
		totalDurationMs: aggregate.totalDurationMs + durationMs,
		responseCount: aggregate.responseCount + 1,
	};
}

function getAverageResponseSpeed(
	completed: ResponseSpeedAggregate,
	current?: CurrentResponseSpeed,
): ResponseSpeedInfo | undefined {
	const hasCurrentData = current !== undefined && current.outputTokens > 0 && current.durationMs > 0;
	const outputTokens = completed.totalOutputTokens + (hasCurrentData ? current.outputTokens : 0);
	const durationMs = completed.totalDurationMs + (hasCurrentData ? current.durationMs : 0);
	const responseCount = completed.responseCount + (hasCurrentData ? 1 : 0);
	const inProgress = current?.inProgress ?? false;
	const tokensPerSecond = calculateTokensPerSecond(outputTokens, durationMs);

	if (tokensPerSecond === undefined && !inProgress) return undefined;

	return {
		tokensPerSecond,
		outputTokens,
		durationMs,
		responseCount,
		inProgress,
	};
}

function estimateTokens(text: string): number {
	return Math.max(1, text.length / 4);
}

function estimateAssistantOutputTokens(message: { content: Array<{ type: string; text?: string; thinking?: string; arguments?: unknown }> }): number {
	let characters = 0;
	for (const block of message.content) {
		if (block.type === "text") characters += block.text?.length ?? 0;
		else if (block.type === "thinking") characters += block.thinking?.length ?? 0;
		else if (block.type === "toolCall") characters += JSON.stringify(block.arguments ?? {}).length;
	}
	return Math.ceil(characters / 4);
}

function formatModelName(ctx: ExtensionContext, pi: ExtensionAPI): string {
	const provider = ctx.model?.provider;
	const model = ctx.model?.id ? ctx.model.id.replace(/^models\//, "") : "no-model";
	const supportsReasoning = ctx.model?.reasoning ?? false;
	const thinking = pi.getThinkingLevel?.() ?? "off";
	const thinkingDisplay = thinking !== "off" ? thinking : supportsReasoning ? "T" : "–";
	const short = provider ? SHORT_NAMES[provider] : undefined;
	const prefix = short?.dropModelPrefix;
	const shortModel = prefix && model.startsWith(prefix) ? model.slice(prefix.length) : model;
	const modelPart = provider ? `${short?.provider ?? provider}/${shortModel}` : model;
	return `${modelPart} [${thinkingDisplay}]`;
}
