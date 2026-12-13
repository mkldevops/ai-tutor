import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { SprintScreen } from "#/components/bonus-sprint";
import { ErrorBox, useAction } from "#/components/form";
import { useProgress } from "#/components/student-progress";
import { sprintFn } from "#/server/functions";
import type { SprintView } from "#/server/services/sprint";

export const Route = createFileRoute("/_authed/students/$studentId/sprint/$runId")({
	loader: ({ params }) => sprintFn({ data: { action: "get", studentId: params.studentId, runId: params.runId } }),
	component: SprintPage,
});

function SprintPage() {
	const { student } = useProgress();
	const loaded = Route.useLoaderData();
	const [sprint, setSprint] = useState<SprintView>(loaded);
	const act = useAction(
		async (data: { action: "get" } | { action: "answer"; position: number; response: string; responseMs?: number }) => {
			const next = await sprintFn({ data: { ...data, studentId: student.id, runId: sprint.runId } });
			setSprint(next);
		},
	);

	return (
		<div className="space-y-4">
			<SprintScreen
				studentId={student.id}
				sprint={sprint}
				pending={act.pending}
				onAnswer={(response, responseMs) =>
					void act.run({ action: "answer", position: sprint.position, response, responseMs })
				}
				onTimeUp={() => void act.run({ action: "get" })}
			/>
			<ErrorBox error={act.error} />
		</div>
	);
}
