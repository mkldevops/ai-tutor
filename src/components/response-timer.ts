import { useCallback, useEffect, useRef } from "react";

export type ResponseTimer = {
	pause: () => void;
	resume: () => void;
	elapsed: () => number;
};

export function createResponseTimer(now: () => number, startHidden = false): ResponseTimer {
	let total = 0;
	let since: number | null = startHidden ? null : now();
	return {
		pause() {
			if (since === null) return;
			total += now() - since;
			since = null;
		},
		resume() {
			if (since === null) since = now();
		},
		elapsed() {
			return Math.max(0, Math.round(total + (since === null ? 0 : now() - since)));
		},
	};
}

const clock = () => performance.now();

export function useResponseTimer(shownKey: string | null): () => number | undefined {
	const timer = useRef<ResponseTimer | null>(null);

	useEffect(() => {
		timer.current = shownKey === null ? null : createResponseTimer(clock, document.visibilityState === "hidden");
	}, [shownKey]);

	useEffect(() => {
		const onVisibility = () => {
			if (document.visibilityState === "hidden") timer.current?.pause();
			else timer.current?.resume();
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, []);

	return useCallback(() => timer.current?.elapsed(), []);
}
