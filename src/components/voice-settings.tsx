import { useState } from "react";
import { setStudentNarrationFn, setStudentVoiceFn } from "#/server/functions";
import { useListener } from "#/voice/use-voice";
import { ErrorBox, useAction } from "./form";

export function VoiceSettings({
	studentId,
	displayName,
	enabled,
	narration,
}: {
	studentId: string;
	displayName: string;
	enabled: boolean;
	narration: boolean;
}) {
	const [on, setOn] = useState(enabled);
	const [reads, setReads] = useState(narration);
	const saveNarration = useAction(async (next: boolean) => {
		setReads(next);
		try {
			const res = await setStudentNarrationFn({ data: { studentId, enabled: next } });
			setReads(res.narration);
		} catch (e) {
			setReads(!next);
			throw e;
		}
	});
	const save = useAction(async (next: boolean) => {
		setOn(next);
		try {
			const res = await setStudentVoiceFn({ data: { studentId, enabled: next } });
			setOn(res.voice);
		} catch (e) {
			setOn(!next);
			throw e;
		}
	});

	return (
		<section className="card space-y-3" data-testid="voice-settings">
			<div>
				<h2 className="h2">Voice</h2>
				<p className="mt-1 text-sm text-soft">
					Nova explains each lesson out loud, then reads questions and feedback. Lesson text that has no recorded clip
					yet is sent to our voice provider, ElevenLabs. Nothing {displayName} types or says is sent.
				</p>
			</div>
			<label className="flex items-center gap-3 text-sm">
				<input
					type="checkbox"
					className="size-5"
					data-testid="narration-setting"
					checked={reads}
					disabled={saveNarration.pending}
					onChange={(e) => void saveNarration.run(e.target.checked)}
				/>
				Nova reads lessons aloud
			</label>
			<ErrorBox error={saveNarration.error} />
			<p className="border-t pt-3 text-sm text-soft">
				Spoken answers (pilot): {displayName} can say an answer instead of typing it. {displayName}'s voice stays on
				this device: it is never recorded, uploaded or stored. It only appears on devices that can recognise speech on
				the device itself; typing always works.
			</p>
			<label className="flex items-center gap-3 text-sm">
				<input
					type="checkbox"
					className="size-5"
					checked={on}
					disabled={save.pending}
					onChange={(e) => void save.run(e.target.checked)}
				/>
				Let {displayName} speak answers
			</label>
			<ErrorBox error={save.error} />
			{on && <DeviceSpeech />}
		</section>
	);
}

function DeviceSpeech() {
	const listener = useListener(true, () => {});
	const { status, error } = listener;
	if (status === "downloadable" || status === "downloading") {
		return (
			<div className="space-y-2 border-t pt-3" data-testid="speech-pack">
				<p className="text-sm text-soft">
					To speak answers, this device needs its speech pack. Download it once here, before the lesson.
				</p>
				<button
					type="button"
					className="btn-secondary"
					disabled={status === "downloading"}
					onClick={() => void listener.install()}
				>
					{status === "downloading" ? "Downloading…" : "Download the speech pack"}
				</button>
				{error && <p className="text-sm text-soft">{error}</p>}
			</div>
		);
	}
	if (status === "ready") {
		return <p className="border-t pt-3 text-sm text-soft">This device is ready for spoken answers.</p>;
	}
	return null;
}
