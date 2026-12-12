import { formatNumber } from "#/curriculum/number-format";
import type { KeptTail } from "#/learning-engine/misconception-feedback";
import "./rounding-tiles.css";

const PLACE_LABELS = ["O", "T", "H", "Th", "TTh", "HTh", "M"];
const PLACE_NAMES = ["ones", "tens", "hundreds", "thousands", "ten thousands", "hundred thousands", "millions"];

type Role = "higher" | "rounded" | "tail";

function columns(n: number, width: number) {
	return String(n).padStart(width, " ").split("");
}

export function roundingTilesText({ given, expected, unit, higherRight }: KeptTail): string {
	const place = PLACE_NAMES[Math.log10(unit)];
	const tail = String(given).slice(-Math.log10(unit));
	return higherRight
		? `Your answer ${formatNumber(given)}: the ${place} digit is right. The digits after it, ${tail}, become 0, so the rounded number is ${formatNumber(expected)}.`
		: `Your answer ${formatNumber(given)} keeps every digit. Rounded to the nearest ${formatNumber(unit)}, the digits after the ${place} digit, ${tail}, become 0: ${formatNumber(expected)}.`;
}

export function RoundingTiles({ keptTail }: { keptTail: KeptTail }) {
	const { given, expected, unit } = keptTail;
	const roundedPlace = Math.log10(unit);
	const width = Math.max(String(given).length, String(expected).length);
	const role = (place: number): Role => (place === roundedPlace ? "rounded" : place < roundedPlace ? "tail" : "higher");
	const rows = [
		{ label: "You answered", kind: "yours", digits: columns(given, width) },
		{ label: "Rounded", kind: "right", digits: columns(expected, width) },
	];
	return (
		<figure className="rounding-tiles" data-testid="rounding-tiles">
			<figcaption className="sr-only" data-testid="rounding-tiles-text">
				{roundingTilesText(keptTail)}
			</figcaption>
			<div
				aria-hidden="true"
				className="rt-grid"
				style={{ gridTemplateColumns: `auto repeat(${width}, minmax(0, 1fr))` }}
			>
				<span />
				{rows[0].digits.map((_, i) => {
					const place = width - 1 - i;
					return (
						<span key={`label-${place}`} className="rt-place" data-role={role(place)}>
							{PLACE_LABELS[place] ?? ""}
						</span>
					);
				})}
				{rows.map((row) => [
					<span key={`${row.kind}-label`} className="rt-row-label meta">
						{row.label}
					</span>,
					...row.digits.map((digit, i) => {
						const place = width - 1 - i;
						return (
							<span
								key={`${row.kind}-${place}`}
								className="rt-tile"
								data-row={row.kind}
								data-role={role(place)}
								data-empty={digit === " " ? "true" : undefined}
							>
								{digit === " " ? "" : digit}
							</span>
						);
					}),
				])}
			</div>
		</figure>
	);
}
