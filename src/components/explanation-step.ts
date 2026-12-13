const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const EQUATION = new RegExp(String.raw`${NUMBER}(?:\s*[+\-−×÷]\s*${NUMBER})+\s*=\s*${NUMBER}`, "g");
const TRAILING = new RegExp(String.raw`^(.*\S)\s*:\s*(${EQUATION.source})\.?$`);

export type StepParts = { lead: string; figures: string[] };

export function splitStep(text: string): StepParts {
	const trimmed = text.trim();
	const trailing = TRAILING.exec(trimmed);
	if (trailing?.[1] && trailing[2]) return { lead: `${trailing[1]}.`, figures: [trailing[2]] };
	return { lead: trimmed, figures: trimmed.match(EQUATION) ?? [] };
}

export const AUTO_ADVANCE_PAUSE_MS = 900;

export type AfterNarration = { kind: "next"; index: number } | { kind: "ready" } | { kind: "stay" };

/** After Nova finishes a step: move on, invite the child to practise on the last step, or wait. Never starts practice. */
export function afterNarration(input: {
	index: number;
	total: number;
	finished: boolean;
	autoPlay: boolean;
}): AfterNarration {
	if (!input.finished || !input.autoPlay) return { kind: "stay" };
	if (input.index >= input.total - 1) return { kind: "ready" };
	return { kind: "next", index: input.index + 1 };
}
