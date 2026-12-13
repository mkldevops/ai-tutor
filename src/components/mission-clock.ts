import { useEffect, useRef, useState } from "react";
import { ITEM_GRACE_MS } from "#/learning-engine/time-box";

export type MissionClockInput = { timeUp: boolean; timeLeftMs: number | null; answerLeftMs: number | null };

export type MissionClock = { limitPassed: boolean; graceOver: boolean; nextChangeMs: number | null };

export function missionClock(input: MissionClockInput, elapsedMs: number): MissionClock {
	const { timeUp, timeLeftMs, answerLeftMs } = input;
	if (timeUp) {
		const graceOver = answerLeftMs === null || elapsedMs >= answerLeftMs;
		return { limitPassed: true, graceOver, nextChangeMs: graceOver ? null : answerLeftMs - elapsedMs };
	}
	if (timeLeftMs === null) return { limitPassed: false, graceOver: false, nextChangeMs: null };
	const graceEnd = timeLeftMs + ITEM_GRACE_MS;
	if (elapsedMs < timeLeftMs) return { limitPassed: false, graceOver: false, nextChangeMs: timeLeftMs - elapsedMs };
	if (elapsedMs < graceEnd) return { limitPassed: true, graceOver: false, nextChangeMs: graceEnd - elapsedMs };
	return { limitPassed: true, graceOver: true, nextChangeMs: null };
}

export function useMissionClock(input: MissionClockInput): MissionClock {
	const receivedAt = useRef(0);
	const [elapsed, setElapsed] = useState(0);
	useEffect(() => {
		if (!input) return;
		receivedAt.current = performance.now();
		setElapsed(0);
	}, [input]);
	const clock = missionClock(input, elapsed);
	const { nextChangeMs } = clock;
	useEffect(() => {
		if (nextChangeMs === null) return;
		const id = window.setTimeout(() => setElapsed(performance.now() - receivedAt.current), nextChangeMs + 50);
		return () => window.clearTimeout(id);
	}, [nextChangeMs]);
	return clock;
}
