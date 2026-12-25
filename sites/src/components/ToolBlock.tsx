import { cn } from "cn";
import type { ReactNode } from "react";

interface Props {
	call: string;
	blocked?: boolean;
	className?: string;
	children: ReactNode;
}

/** One tool call and its result, colored the way pi colors them. */
export function ToolBlock({ call, blocked = false, className, children }: Props) {
	const [tool, ...args] = call.split(" ");
	return (
		<div className={cn("rounded-md px-3 py-2 font-mono text-[13px] leading-relaxed", blocked ? "bg-pi-error-bg" : "bg-pi-ok-bg", className)}>
			<div className="text-pi-tool">
				<span className="font-bold">{tool}</span> {args.join(" ")}
			</div>
			<div className="break-words whitespace-pre-wrap text-pi-output">{children}</div>
		</div>
	);
}
