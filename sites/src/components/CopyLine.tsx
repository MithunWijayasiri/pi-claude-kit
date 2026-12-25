import { cn } from "cn";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

export function CopyLine({ text, className }: { text: string; className?: string }) {
	const [copiedText, setCopiedText] = useState<string>();
	const copied = copiedText === text;
	useEffect(() => {
		if (copiedText === undefined) return;
		const timer = setTimeout(() => setCopiedText(undefined), 1800);
		return () => clearTimeout(timer);
	}, [copiedText]);

	return (
		<div className={cn("flex items-start gap-2 rounded-lg border bg-card py-1.5 pr-1.5 pl-4", className)}>
			<pre className="min-w-0 flex-1 overflow-x-auto py-1 text-sm leading-relaxed">{text}</pre>
			<Button
				variant="ghost"
				size="icon"
				aria-label={copied ? "Copied" : "Copy"}
				onClick={async () => {
					await navigator.clipboard.writeText(text);
					setCopiedText(text);
				}}
			>
				{copied ? <CheckIcon className="text-pi-success" /> : <CopyIcon />}
			</Button>
		</div>
	);
}
