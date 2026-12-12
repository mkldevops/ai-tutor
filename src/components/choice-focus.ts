import type { KeyboardEvent } from "react";

const CHOICE_STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 };

export function moveChoiceFocus(e: KeyboardEvent<HTMLFieldSetElement>) {
	const step = CHOICE_STEPS[e.key];
	if (!step) return;
	const buttons = [...e.currentTarget.querySelectorAll("button")];
	const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
	if (current < 0) return;
	e.preventDefault();
	const count = buttons.length;
	buttons[(((current + step) % count) + count) % count]?.focus();
}
