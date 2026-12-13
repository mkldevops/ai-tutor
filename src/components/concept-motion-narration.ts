export type MotionNarrationCallbacks = {
	onNarrate?: (text: string) => void;
	onPauseNarration?: () => void;
};

/** Read callbacks at the moment of interaction, never once per animation frame. */
export function createCaptionNarrator(readCallbacks: () => MotionNarrationCallbacks) {
	let speaking = false;
	return {
		stop: () => {
			speaking = false;
			readCallbacks().onPauseNarration?.();
		},
		hear: (caption: string) => {
			const callbacks = readCallbacks();
			callbacks.onPauseNarration?.();
			callbacks.onNarrate?.(caption);
			speaking = Boolean(callbacks.onNarrate);
		},
		/** On unmount, silence only a caption this animation started, never Nova's lesson voice. */
		release: () => {
			if (!speaking) return;
			speaking = false;
			readCallbacks().onPauseNarration?.();
		},
	};
}
