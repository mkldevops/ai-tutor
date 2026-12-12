import { SPRINT_ANNOUNCE_AT_SECONDS } from "#/learning-engine/sprint";

export const secondsLeft = (remainingMs: number) => Math.max(0, Math.ceil(remainingMs / 1000));

export function sprintAnnouncement(seconds: number, finished: boolean): string {
	if (finished) return "Time is up.";
	if (seconds <= SPRINT_ANNOUNCE_AT_SECONDS) return `${SPRINT_ANNOUNCE_AT_SECONDS} seconds left.`;
	return "";
}

export function sprintVerdict(right: number, best: number, previousBest: number): string {
	if (right === 0) return "No right answers this time. The next sprint starts from zero.";
	if (right > previousBest) return "A new best sprint.";
	if (right === best) return "Level with your best sprint.";
	return `Your best is ${best}.`;
}
