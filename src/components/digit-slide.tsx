import { type KeyboardEvent, type Ref, useId, useState } from "react";
import {
	fitsGrid,
	SLIDE_COLUMNS,
	type SlideDigits,
	slideCells,
	slideQuestion,
	slideValue,
} from "#/curriculum/digit-slide";
import "./digit-slide.css";

export type SlideAction = "left" | "right" | "check";

export function slideKeyAction(key: string): SlideAction | null {
	if (key === "ArrowLeft") return "left";
	if (key === "ArrowRight") return "right";
	if (key === "Enter") return "check";
	return null;
}

/** One column left multiplies by 10; returns the same shift when the digits would leave the grid. */
export function nextShift(start: SlideDigits, shift: number, action: "left" | "right"): number {
	const next = shift + (action === "left" ? 1 : -1);
	return fitsGrid(start, next) ? next : shift;
}

type Props = {
	prompt: string;
	disabled?: boolean;
	onCheck: (value: string) => void;
	gridRef?: Ref<HTMLFieldSetElement>;
	initialShift?: number;
};

function Arrow({ left }: { left: boolean }) {
	return (
		<svg
			aria-hidden="true"
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
		>
			<path d={left ? "M19 12H5M11 6l-6 6 6 6" : "M5 12h14M13 6l6 6-6 6"} />
		</svg>
	);
}

export function DigitSlide({ prompt, disabled = false, onCheck, gridRef, initialShift = 0 }: Props) {
	const question = slideQuestion(prompt);
	const [shift, setShift] = useState(initialShift);
	const [moved, setMoved] = useState<"left" | "right" | null>(null);
	const ids = useId();
	if (!question) return null;
	const { start } = question;
	const value = slideValue(start, shift);
	const cells = slideCells(start, shift);
	const canLeft = !disabled && fitsGrid(start, shift + 1);
	const canRight = !disabled && fitsGrid(start, shift - 1);

	const run = (action: SlideAction) => {
		if (disabled) return;
		if (action === "check") return onCheck(value);
		const next = nextShift(start, shift, action);
		if (next === shift) return;
		setShift(next);
		setMoved(action);
	};
	const onKeyDown = (e: KeyboardEvent<HTMLFieldSetElement>) => {
		const action = slideKeyAction(e.key);
		if (!action) return;
		e.preventDefault();
		run(action);
	};

	return (
		<div className="digit-slide space-y-4" data-testid="digit-slide" data-start={slideValue(start, 0)}>
			<fieldset
				ref={gridRef}
				className="ds-grid"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: the grid is the keyboard target for arrow-key slides
				tabIndex={0}
				aria-label="Place value grid"
				aria-describedby={`${ids}-keys`}
				data-testid="digit-slide-grid"
				data-moved={moved ?? undefined}
				onKeyDown={onKeyDown}
			>
				<p id={`${ids}-keys`} className="sr-only">
					Use the left and right arrow keys to slide every digit one column. Press Enter to check.
				</p>
				<table className="ds-table">
					<caption className="sr-only">Your number in place value columns</caption>
					<thead>
						<tr>
							{SLIDE_COLUMNS.slice(0, 4).map((c) => (
								<th key={c.place} scope="col" className="ds-place">
									<abbr title={c.name}>{c.label}</abbr>
								</th>
							))}
							<th scope="col" className="ds-place ds-point-col">
								<span className="sr-only">Decimal point</span>
							</th>
							{SLIDE_COLUMNS.slice(4).map((c) => (
								<th key={c.place} scope="col" className="ds-place">
									<span className="ds-long">{c.label}</span>
									<span className="ds-short" aria-hidden="true">
										{c.place === -1 ? "1/10" : "1/100"}
									</span>
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						<tr key={shift}>
							{cells.flatMap((cell) => {
								const td = (
									<td key={cell.place} className="ds-tile" data-kind={cell.kind} data-place={cell.place}>
										{cell.digit}
									</td>
								);
								return cell.place === 0
									? [
											td,
											<td key="point" className="ds-point">
												.
											</td>,
										]
									: [td];
							})}
						</tr>
					</tbody>
				</table>
			</fieldset>
			<div className="ds-controls">
				<button type="button" className="btn-secondary ds-move" disabled={!canLeft} onClick={() => run("left")}>
					<Arrow left />
					Slide left · bigger
				</button>
				<div className="ds-value">
					<span className="meta" id={`${ids}-value`}>
						Your number
					</span>
					<output aria-live="polite" aria-labelledby={`${ids}-value`} data-testid="slide-value">
						{value}
					</output>
				</div>
				<button type="button" className="btn-secondary ds-move" disabled={!canRight} onClick={() => run("right")}>
					Slide right · smaller
					<Arrow left={false} />
				</button>
			</div>
			<button type="button" className="btn" disabled={disabled} onClick={() => run("check")}>
				Check
			</button>
		</div>
	);
}
