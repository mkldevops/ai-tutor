import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { requireParentArea } from "#/components/parent-gate";
import { formatDay, SessionReportView } from "#/components/session-report";
import { getSessionReportFn, reportDaySchema } from "#/server/functions";

export const Route = createFileRoute("/_authed/students/$studentId/report")({
	beforeLoad: requireParentArea,
	validateSearch: z.object({ day: reportDaySchema.optional().catch(undefined) }),
	loaderDeps: ({ search }) => ({ day: search.day }),
	loader: ({ params, deps }) => getSessionReportFn({ data: { studentId: params.studentId, day: deps.day } }),
	head: () => ({ meta: [{ title: "Session report · AI Tutor" }] }),
	component: SessionReportPage,
});

function SessionReportPage() {
	const page = Route.useLoaderData();
	const name = page.student.displayName;
	const report = page.report;
	return (
		<section aria-labelledby="session-report-title" className="space-y-4">
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h2 id="session-report-title" className="h2">
					{report ? `Session report · ${formatDay(report.day)}` : "Session report"}
				</h2>
				<Link to="/students/$studentId/progress" params={{ studentId: page.student.id }} className="link text-sm">
					Back to progress
				</Link>
			</div>
			{page.days.length > 1 && (
				<nav aria-label="Previous sessions" data-testid="session-days">
					<ul className="flex flex-wrap gap-2">
						{page.days.map((day) => (
							<li key={day}>
								<Link
									to="/students/$studentId/report"
									params={{ studentId: page.student.id }}
									search={{ day }}
									className="chip"
									aria-current={day === report?.day ? "page" : undefined}
								>
									{formatDay(day)}
								</Link>
							</li>
						))}
					</ul>
				</nav>
			)}
			{page.truncated && (
				<p className="note-hint text-sm">Only the most recent activity is read; older sessions are left out.</p>
			)}
			{report ? (
				<SessionReportView report={report} name={name} />
			) : (
				<p className="card text-ink-soft" data-testid="session-report-empty">
					{page.truncated
						? `${name}'s history is too long to read a full day here.`
						: `${name} has no mission answers yet. A report appears here after each day of practice.`}
				</p>
			)}
		</section>
	);
}
