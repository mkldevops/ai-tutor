import { useCallback, useEffect, useRef, useState } from "react";
import { speakFn } from "#/server/functions";
import { toSpeech } from "./spoken";

const LANG = "en-GB";
const LOCAL = { langs: [LANG], processLocally: true };

type Availability = "available" | "downloadable" | "downloading" | "unavailable";

type RecognitionAlternative = { transcript: string };
type RecognitionEvent = { results: ArrayLike<ArrayLike<RecognitionAlternative>> };
type RecognitionErrorEvent = { error: string };

type Recognition = {
	lang: string;
	processLocally: boolean;
	interimResults: boolean;
	maxAlternatives: number;
	onresult: ((e: RecognitionEvent) => void) | null;
	onerror: ((e: RecognitionErrorEvent) => void) | null;
	onend: (() => void) | null;
	start: () => void;
	abort: () => void;
};

type RecognitionCtor = {
	new (): Recognition;
	available?: (o: typeof LOCAL) => Promise<Availability>;
	install?: (o: typeof LOCAL) => Promise<boolean>;
};

function recognitionCtor(): RecognitionCtor | null {
	if (typeof window === "undefined") return null;
	const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
	return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const REMOTE_WAIT_MS = 8_000;
const MAX_REMOTE_CHARS = 600;

/** Browser voices sometimes never fire `end`; give up waiting after a generous estimate. */
export const speechTimeoutMs = (spoken: string) =>
	3_000 + spoken.length * 90 + (spoken.match(/\d/g)?.length ?? 0) * 350;
const STILL_SPEAKING_RECHECK_MS = 1_500;
const MAX_SPEECH_WAIT_MS = 90_000;

const hasSynth = () => typeof window !== "undefined" && "speechSynthesis" in window;

export function useSpeaker(enabled: boolean) {
	const [supported, setSupported] = useState(false);
	const [speaking, setSpeaking] = useState(false);
	const remote = useRef(true);
	const clips = useRef(new Map<string, string>());
	const audio = useRef<HTMLAudioElement | null>(null);
	const turn = useRef(0);
	const primed = useRef(false);
	const finish = useRef<((done: boolean) => void) | null>(null);
	const settle = useCallback((done: boolean) => {
		const resolve = finish.current;
		finish.current = null;
		resolve?.(done);
	}, []);

	useEffect(() => {
		setSupported(enabled && typeof window !== "undefined" && (hasSynth() || "Audio" in window));
	}, [enabled]);

	const silence = useCallback(() => {
		turn.current++;
		settle(false);
		audio.current?.pause();
		audio.current = null;
		setSpeaking(false);
		if (hasSynth()) window.speechSynthesis.cancel();
	}, [settle]);

	useEffect(() => {
		if (!supported) return;
		return silence;
	}, [supported, silence]);

	const browserSpeak = useCallback(
		(spoken: string, mine: number) => {
			if (!hasSynth()) {
				if (mine === turn.current) settle(false);
				return;
			}
			const synth = window.speechSynthesis;
			const utterance = new SpeechSynthesisUtterance(spoken);
			utterance.lang = LANG;
			utterance.rate = 0.95;
			const voice = synth.getVoices().find((v) => v.lang === LANG);
			if (voice) utterance.voice = voice;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const startedAt = Date.now();
			const wait = (ms: number) => {
				timer = setTimeout(() => {
					const stillSpeaking = synth.speaking && Date.now() - startedAt < MAX_SPEECH_WAIT_MS;
					if (stillSpeaking && mine === turn.current) wait(STILL_SPEAKING_RECHECK_MS);
					else end(true);
				}, ms);
			};
			wait(speechTimeoutMs(spoken));
			const end = (done: boolean) => {
				clearTimeout(timer);
				if (mine !== turn.current) return;
				setSpeaking(false);
				settle(done);
			};
			utterance.onstart = () => {
				if (mine === turn.current) setSpeaking(true);
			};
			utterance.onend = () => end(true);
			utterance.onerror = () => end(false);
			synth.speak(utterance);
		},
		[settle],
	);

	const remoteClip = useCallback(async (spoken: string): Promise<string | null> => {
		const known = clips.current.get(spoken);
		if (known) return known;
		if (!remote.current || spoken.length > MAX_REMOTE_CHARS) return null;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const late = new Promise<null>((resolve) => {
			timer = setTimeout(() => resolve(null), REMOTE_WAIT_MS);
		});
		const res = await Promise.race([speakFn({ data: { text: spoken } }).catch(() => null), late]).finally(() =>
			clearTimeout(timer),
		);
		if (res?.status === "off") {
			remote.current = false;
			if (!hasSynth()) setSupported(false);
		}
		if (!res?.audio) return null;
		const src = `data:audio/mpeg;base64,${res.audio}`;
		clips.current.set(spoken, src);
		return src;
	}, []);

	const speak = useCallback(
		async (text: string): Promise<boolean> => {
			if (!supported || !text.trim()) return false;
			if (!primed.current && hasSynth()) {
				primed.current = true;
				window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));
			}
			silence();
			const mine = turn.current;
			const finished = new Promise<boolean>((resolve) => {
				finish.current = resolve;
			});
			const spoken = toSpeech(text);
			const src = await remoteClip(spoken);
			if (mine !== turn.current) return finished;
			if (!src) {
				browserSpeak(spoken, mine);
				return finished;
			}
			let fellBack = false;
			const fallBack = () => {
				if (fellBack || mine !== turn.current) return;
				fellBack = true;
				clips.current.delete(spoken);
				audio.current = null;
				setSpeaking(false);
				browserSpeak(spoken, mine);
			};
			const el = new Audio(src);
			audio.current = el;
			el.onplaying = () => {
				if (mine === turn.current) setSpeaking(true);
			};
			el.onended = () => {
				if (mine !== turn.current) return;
				setSpeaking(false);
				settle(true);
			};
			el.onerror = fallBack;
			await el.play().catch(fallBack);
			return finished;
		},
		[supported, silence, remoteClip, browserSpeak, settle],
	);

	const stop = useCallback(() => silence(), [silence]);

	return { supported, speaking, speak, stop };
}

export type ListenerStatus =
	| "off"
	| "checking"
	| "ready"
	| "downloadable"
	| "downloading"
	| "listening"
	| "unavailable";

export function useListener(enabled: boolean, onResult: (alternatives: string[]) => void) {
	const [status, setStatus] = useState<ListenerStatus>("off");
	const [error, setError] = useState<string | null>(null);
	const recognition = useRef<Recognition | null>(null);
	const handler = useRef(onResult);
	handler.current = onResult;

	useEffect(() => {
		if (!enabled) {
			setStatus("off");
			return;
		}
		const ctor = recognitionCtor();
		if (!ctor?.available) {
			setStatus("unavailable");
			return;
		}
		let cancelled = false;
		setStatus("checking");
		ctor
			.available(LOCAL)
			.then((a) => {
				if (!cancelled) setStatus(a === "available" ? "ready" : a);
			})
			.catch(() => {
				if (!cancelled) setStatus("unavailable");
			});
		return () => {
			cancelled = true;
			recognition.current?.abort();
		};
	}, [enabled]);

	const install = useCallback(async () => {
		const ctor = recognitionCtor();
		if (!ctor?.install) return;
		setError(null);
		setStatus("downloading");
		const ok = await ctor.install(LOCAL).catch(() => false);
		setStatus(ok ? "ready" : "downloadable");
		if (!ok) setError("The speech pack could not be downloaded. Try again later.");
	}, []);

	const listen = useCallback(() => {
		const ctor = recognitionCtor();
		if (!ctor || status !== "ready") return;
		setError(null);
		const rec = new ctor();
		rec.lang = LANG;
		rec.processLocally = true;
		rec.interimResults = false;
		rec.maxAlternatives = 3;
		rec.onresult = (e) => {
			const first = e.results[0];
			if (!first) return;
			handler.current(Array.from(first, (a) => a.transcript));
		};
		rec.onerror = (e) => {
			if (e.error === "no-speech" || e.error === "aborted") return;
			setError(
				e.error === "not-allowed"
					? "The microphone is blocked. You can still type your answer."
					: "I could not hear that. Try again or type your answer.",
			);
		};
		rec.onend = () => {
			recognition.current = null;
			setStatus("ready");
		};
		recognition.current = rec;
		setStatus("listening");
		try {
			rec.start();
		} catch {
			recognition.current = null;
			setStatus("ready");
			setError("I could not start listening. You can still type your answer.");
		}
	}, [status]);

	const stop = useCallback(() => recognition.current?.abort(), []);

	return { status, error, install, listen, stop };
}
