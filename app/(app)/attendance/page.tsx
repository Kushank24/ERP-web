"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, apiBlob } from "@/lib/api";

// ── Types ─────────────────────────────────────────────────────────────────────

type Status = "P" | "A" | "S" | "H" | "SL" | "LW";

type Employee = {
  id: number;
  name: string;
  employee_group: string;
  active: boolean;
  marks: Record<string, Status>;
};

type Day = { day: number; date: string; weekday: string; is_sunday: boolean };

// One employee's target (or, if undefined, cleared) mark for a bulk write.
type BulkEntry = { employeeId: number; status: Status | undefined };

type Grid = {
  month: string;
  days: Day[];
  statuses: Status[];
  groups: Array<{ group: string; employees: Employee[] }>;
  employee_count: number;
};

// ── Status key ────────────────────────────────────────────────────────────────

// The key printed on the attendance sheet.
const STATUS_LABEL: Record<Status, string> = {
  P:  "Present",
  A:  "Absent",
  S:  "Sunday",
  H:  "Holiday",
  SL: "Sick Leave",
  LW: "Leave With Pay",
};

const STATUS_CLS: Record<Status, string> = {
  P:  "bg-green-500/15 text-green-400",
  A:  "bg-red-500/15 text-red-400",
  S:  "bg-slate-500/20 text-slate-400",
  H:  "bg-amber-500/15 text-amber-400",
  SL: "bg-fuchsia-500/15 text-fuchsia-400",
  LW: "bg-teal-500/15 text-teal-400",
};

// Click order for a cell. Sunday and Holiday are set in bulk from the toolbar
// rather than clicked through on every cell, so they sit outside the cycle —
// an existing S or H still displays and clicking it starts the cycle again.
const CYCLE: Status[] = ["P", "A", "SL", "LW"];

function nextStatus(current: Status | undefined): Status | null {
  if (!current) return CYCLE[0];
  const i = CYCLE.indexOf(current);
  if (i === -1) return CYCLE[0];      // cycling out of S or H
  return i === CYCLE.length - 1 ? null : CYCLE[i + 1];
}

// ── Month helpers ─────────────────────────────────────────────────────────────

function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AttendancePage() {
  const [month, setMonth]     = useState(currentMonth());
  const [grid, setGrid]       = useState<Grid | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);
  const [notice, setNotice]   = useState<string | null>(null);
  const [saving, setSaving]   = useState(0);
  const [adding, setAdding]   = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);

  // "Bulk action for a day" panel — any date within the month in view, any
  // status, applied to (or cleared for) everyone at once.
  const [bulkDate, setBulkDate] = useState(todayIso());
  const [bulkStatus, setBulkStatus] = useState<Status>("P");

  // The exact previous state of whatever the last bulk action touched, so
  // Undo can restore precisely that — not a blanket assumption that
  // everything was blank beforehand.
  const [undoAction, setUndoAction] = useState<{ day: Day; entries: BulkEntry[]; description: string } | null>(null);

  const load = useCallback((m: string) => {
    setLoading(true);
    setError(null);
    api<Grid>(`/api/v1/attendance?month=${m}`)
      .then((g) => { setGrid(g); setLoading(false); })
      .catch((e) => { setError(e.message); setLoading(false); });
  }, []);

  useEffect(() => { load(month); setUndoAction(null); }, [month, load]);

  // Keep the bulk-action date inside the month currently in view — switching
  // months via the picker above would otherwise leave it pointing at a date
  // the grid doesn't have loaded.
  useEffect(() => {
    if (!grid) return;
    if (grid.days.some((d) => d.date === bulkDate)) return;
    setBulkDate(grid.days.find((d) => d.date === todayIso())?.date ?? grid.days[0].date);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid]);

  // Marks are written optimistically: the database sits ~430ms away and a
  // month sheet is filled in many clicks, so waiting per cell would be unusable.
  // A failed write rolls that cell back and says so.
  const setMark = useCallback(async (employeeId: number, day: Day, status: Status | null) => {
    const before = grid;
    if (!before) return;
    setGrid({
      ...before,
      groups: before.groups.map((g) => ({
        ...g,
        employees: g.employees.map((e) => {
          if (e.id !== employeeId) return e;
          const marks = { ...e.marks };
          if (status) marks[String(day.day)] = status;
          else delete marks[String(day.day)];
          return { ...e, marks };
        }),
      })),
    });
    setSaving((n) => n + 1);
    try {
      await api("/api/v1/attendance/mark", {
        method: "PUT",
        json: { employee_id: employeeId, attendance_date: day.date, status },
      });
      setNotice(null);
    } catch (e) {
      setGrid(before);
      setError(`Could not save that mark: ${(e as Error).message}`);
    } finally {
      setSaving((n) => n - 1);
    }
  }, [grid]);

  const bulkMark = useCallback(async (
    marks: Array<{ employee_id: number; attendance_date: string; status: Status }>,
    description: string,
  ) => {
    if (marks.length === 0) { setNotice(`Nothing to do — ${description} already set.`); return; }
    setSaving((n) => n + 1);
    setError(null);
    try {
      await api("/api/v1/attendance/mark/bulk", { method: "PUT", json: { marks } });
      setNotice(`${description}: ${marks.length} mark${marks.length === 1 ? "" : "s"} saved.`);
      load(month);
    } catch (e) {
      setError(`Could not save: ${(e as Error).message}`);
    } finally {
      setSaving((n) => n - 1);
    }
  }, [load, month]);

  const allEmployees = useMemo(
    () => grid?.groups.flatMap((g) => g.employees) ?? [],
    [grid],
  );

  const fillSundays = useCallback(() => {
    if (!grid) return;
    const sundays = grid.days.filter((d) => d.is_sunday);
    const marks = allEmployees.flatMap((e) =>
      sundays
        .filter((d) => !e.marks[String(d.day)])
        .map((d) => ({ employee_id: e.id, attendance_date: d.date, status: "S" as Status })),
    );
    bulkMark(marks, "Sundays filled");
  }, [grid, allEmployees, bulkMark]);

  // Sets (or clears, for an undefined status) each listed employee's mark
  // for `day`, in local state only — used to make bulk actions feel instant
  // while the write happens in the background.
  const applyLocalEntries = useCallback((day: Day, entries: BulkEntry[]) => {
    const target = new Map(entries.map((en) => [en.employeeId, en.status]));
    setGrid((before) => before && ({
      ...before,
      groups: before.groups.map((g) => ({
        ...g,
        employees: g.employees.map((e) => {
          if (!target.has(e.id)) return e;
          const marks = { ...e.marks };
          const status = target.get(e.id);
          if (status) marks[String(day.day)] = status;
          else delete marks[String(day.day)];
          return { ...e, marks };
        }),
      })),
    }));
  }, []);

  // Shared engine for every "touch a whole day at once" action — mark the
  // rest present, set everyone to one status, or clear the day. Applies the
  // target entries immediately, writes them in the background, and remembers
  // each affected employee's *previous* mark (not just "blank") so Undo can
  // restore exactly what was there before, whatever it was — including
  // redoing it again by hitting Undo a second time.
  const performBulk = useCallback(async (day: Day, targets: BulkEntry[], description: string) => {
    if (targets.length === 0) {
      setNotice(`Nothing to do — ${description}.`);
      return;
    }
    const byId = new Map(allEmployees.map((e) => [e.id, e]));
    const previous: BulkEntry[] = targets.map((t) => ({
      employeeId: t.employeeId,
      status: byId.get(t.employeeId)?.marks[String(day.day)],
    }));

    applyLocalEntries(day, targets);
    setUndoAction(null);
    setSaving((n) => n + 1);
    setError(null);
    try {
      await api("/api/v1/attendance/mark/bulk", {
        method: "PUT",
        json: {
          marks: targets.map((t) => ({ employee_id: t.employeeId, attendance_date: day.date, status: t.status ?? null })),
        },
      });
      setNotice(`${description}: ${targets.length} mark${targets.length === 1 ? "" : "s"} updated.`);
      setUndoAction({ day, entries: previous, description: `Undo — ${description}` });
    } catch (e) {
      applyLocalEntries(day, previous);
      setError(`Could not save: ${(e as Error).message}`);
    } finally {
      setSaving((n) => n - 1);
    }
  }, [allEmployees, applyLocalEntries]);

  // Marks everyone not yet marked for `day` as Present — leaves existing
  // marks untouched.
  const markRestPresent = useCallback((day: Day) => {
    const targets = allEmployees
      .filter((e) => !e.marks[String(day.day)])
      .map((e) => ({ employeeId: e.id, status: "P" as Status }));
    performBulk(day, targets, `Day ${day.day} — remaining marked present`);
  }, [allEmployees, performBulk]);

  // Overwrites every employee's mark for `day` with one status, replacing
  // whatever was there — used by the "set everyone to…" bulk-day action.
  const setAllForDay = useCallback((day: Day, status: Status) => {
    const targets = allEmployees.map((e) => ({ employeeId: e.id, status }));
    performBulk(day, targets, `Day ${day.day} — everyone set to ${STATUS_LABEL[status]}`);
  }, [allEmployees, performBulk]);

  // Clears every mark on `day`, regardless of who set it or to what.
  const clearDay = useCallback((day: Day) => {
    const targets = allEmployees
      .filter((e) => e.marks[String(day.day)])
      .map((e) => ({ employeeId: e.id, status: undefined }));
    performBulk(day, targets, `Day ${day.day} — cleared`);
  }, [allEmployees, performBulk]);

  // Restores the previous bulk action's snapshot. Running it again "redoes"
  // the change, since it captures the pre-undo state as a new undo target.
  const undoLastBulk = useCallback(() => {
    if (!undoAction) return;
    performBulk(undoAction.day, undoAction.entries, undoAction.description);
  }, [undoAction, performBulk]);

  const today = todayIso();
  const todayInView = grid?.days.find((d) => d.date === today);
  const bulkDay = grid?.days.find((d) => d.date === bulkDate);

  const confirmAndSetAll = () => {
    if (!bulkDay) return;
    const n = allEmployees.length;
    if (!confirm(`Set all ${n} employee${n === 1 ? "" : "s"} to "${STATUS_LABEL[bulkStatus]}" on ${bulkDay.weekday} ${bulkDate}? This overwrites any existing marks for that day.`)) return;
    setAllForDay(bulkDay, bulkStatus);
  };

  const confirmAndClearDay = () => {
    if (!bulkDay) return;
    if (!confirm(`Clear every mark on ${bulkDay.weekday} ${bulkDate}? This cannot be undone except with the Undo button.`)) return;
    clearDay(bulkDay);
  };

  /** Download the month in view as a printable sheet. */
  async function downloadPdf() {
    setPdfLoading(true);
    setError(null);
    try {
      const { blob, filename } = await apiBlob(`/api/v1/attendance/pdf?month=${month}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename || `Attendance-${month}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(`Could not download the PDF: ${(e as Error).message}`);
    } finally {
      setPdfLoading(false);
    }
  }

  return (
    <div className="space-y-5">

      {/* ── Toolbar ── */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1">
          <button
            type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))}
            className="rounded-lg border border-surface-border px-2.5 py-1.5 text-sm text-slate-300 hover:border-accent hover:text-accent"
            aria-label="Previous month"
          >‹</button>
          <input
            type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="rounded-lg border border-surface-border bg-[#0f1419] px-3 py-1.5 text-sm text-white focus:border-accent focus:outline-none"
          />
          <button
            type="button" onClick={() => setMonth((m) => shiftMonth(m, 1))}
            className="rounded-lg border border-surface-border px-2.5 py-1.5 text-sm text-slate-300 hover:border-accent hover:text-accent"
            aria-label="Next month"
          >›</button>
        </div>

        {month !== currentMonth() && (
          <button type="button" onClick={() => setMonth(currentMonth())}
            className="text-xs text-accent hover:underline">This month</button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {todayInView && (
            <button
              type="button" onClick={() => markRestPresent(todayInView)}
              className="rounded-lg border border-surface-border px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-green-500/50 hover:text-green-400"
            >
              Mark rest present today
            </button>
          )}
          {undoAction && (
            <button
              type="button" onClick={undoLastBulk} title={undoAction.description}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-400 transition-colors hover:border-amber-400"
            >
              Undo ({undoAction.entries.length})
            </button>
          )}
          <button
            type="button" onClick={fillSundays}
            className="rounded-lg border border-surface-border px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-accent hover:text-accent"
          >
            Fill Sundays
          </button>
          <button
            type="button" onClick={downloadPdf}
            disabled={pdfLoading || loading || !grid}
            title={`Download ${monthLabel(month)} as a PDF`}
            className="rounded-lg border border-surface-border px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            {pdfLoading ? "Preparing…" : "Download PDF"}
          </button>
          <button
            type="button" onClick={() => setAnalyticsOpen(true)}
            className="rounded-lg border border-surface-border px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-accent hover:text-accent"
          >
            Analytics
          </button>
          <button
            type="button" onClick={() => setAdding(true)}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            Add employee
          </button>
        </div>
      </div>

      {/* ── Bulk action for a specific day ── */}
      {grid && grid.days.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-surface-border bg-[#0f1419] px-4 py-3">
          <span className="text-[11px] font-medium text-slate-500">Bulk-set a day:</span>
          <input
            type="date" value={bulkDate} onChange={(e) => e.target.value && setBulkDate(e.target.value)}
            min={grid.days[0].date} max={grid.days[grid.days.length - 1].date}
            className="rounded-lg border border-surface-border bg-[#0b0f14] px-2.5 py-1.5 text-xs text-white focus:border-accent focus:outline-none"
          />
          <select
            value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value as Status)}
            className="rounded-lg border border-surface-border bg-[#0b0f14] px-2.5 py-1.5 text-xs text-white focus:border-accent focus:outline-none"
          >
            {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
              <option key={s} value={s}>{STATUS_LABEL[s]}</option>
            ))}
          </select>
          <button
            type="button" onClick={confirmAndSetAll} disabled={!bulkDay}
            className="rounded-lg border border-surface-border px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-green-500/50 hover:text-green-400 disabled:opacity-40"
          >
            Set everyone
          </button>
          <button
            type="button" onClick={confirmAndClearDay} disabled={!bulkDay}
            className="rounded-lg border border-surface-border px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-red-500/50 hover:text-red-400 disabled:opacity-40"
          >
            Clear day
          </button>
        </div>
      )}

      {/* ── Status key ── */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
          <div key={s} className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <span className={`inline-flex h-4 w-5 items-center justify-center rounded text-[10px] font-semibold ${STATUS_CLS[s]}`}>{s}</span>
            {STATUS_LABEL[s]}
          </div>
        ))}
        <span className="text-[11px] text-slate-600">
          Click a cell to cycle {CYCLE.join(" → ")} → blank
        </span>
        {saving > 0 && <span className="text-[11px] text-accent">Saving…</span>}
      </div>

      {error && (
        <div className="rounded-lg border border-red-800/40 bg-red-950/20 px-4 py-2.5 text-sm text-red-400" role="alert">
          {error}
        </div>
      )}
      {notice && !error && (
        <div className="rounded-lg border border-surface-border bg-white/[0.02] px-4 py-2.5 text-xs text-slate-400">
          {notice}
        </div>
      )}

      {adding && (
        <AddEmployee
          groups={grid?.groups.map((g) => g.group) ?? []}
          onClose={() => setAdding(false)}
          onAdded={() => { setAdding(false); load(month); }}
        />
      )}

      {analyticsOpen && (
        <EmployeeAnalytics
          employees={allEmployees.map((e) => ({ id: e.id, name: e.name, employee_group: e.employee_group }))}
          onClose={() => setAnalyticsOpen(false)}
        />
      )}

      {/* ── Grid ── */}
      {loading ? (
        <div className="h-96 animate-pulse rounded-xl bg-white/[0.04]" />
      ) : !grid || grid.employee_count === 0 ? (
        <div className="rounded-xl border border-surface-border bg-[#0f1419] p-10 text-center">
          <p className="text-sm text-slate-400">No employees on the roster yet.</p>
          <p className="mt-1 text-xs text-slate-600">Add one to start marking attendance.</p>
        </div>
      ) : (
        grid.groups.map((group) => (
          <MonthTable
            key={group.group}
            groupName={group.group}
            employees={group.employees}
            days={grid.days}
            today={today}
            onCellClick={setMark}
          />
        ))
      )}
    </div>
  );
}

// ── One group's month table ───────────────────────────────────────────────────

function MonthTable({
  groupName, employees, days, today, onCellClick,
}: {
  groupName: string;
  employees: Employee[];
  days: Day[];
  today: string;
  onCellClick: (employeeId: number, day: Day, status: Status | null) => void;
}) {
  return (
    <div className="rounded-xl border border-surface-border bg-[#0f1419]">
      <div className="flex items-center justify-between border-b border-surface-border px-5 py-3">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{groupName}</p>
        <p className="text-[11px] text-slate-600">{employees.length} on roster</p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 min-w-[180px] bg-[#0f1419] px-4 py-2 text-left font-medium text-slate-400">
                Employee
              </th>
              {days.map((d) => (
                <th
                  key={d.day}
                  className={`w-7 px-0 py-2 text-center font-medium ${
                    d.date === today ? "text-accent" : d.is_sunday ? "text-slate-600" : "text-slate-500"
                  }`}
                  title={`${d.weekday} ${d.day}`}
                >
                  {d.day}
                </th>
              ))}
              {(["P", "A", "S", "H", "LW", "SL"] as Status[]).map((s) => (
                <th key={s} className="w-8 px-0 py-2 text-center font-semibold text-slate-400" title={STATUS_LABEL[s]}>
                  {s}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {employees.map((e) => {
              const totals = days.reduce((acc, d) => {
                const s = e.marks[String(d.day)];
                if (s) acc[s] = (acc[s] ?? 0) + 1;
                return acc;
              }, {} as Partial<Record<Status, number>>);

              return (
                <tr key={e.id} className="border-t border-surface-border/60">
                  <td className="sticky left-0 z-10 bg-[#0f1419] px-4 py-1.5 text-slate-200">
                    {e.name}
                  </td>
                  {days.map((d) => {
                    const status = e.marks[String(d.day)];
                    return (
                      <td key={d.day} className={`p-0 text-center ${d.is_sunday ? "bg-white/[0.02]" : ""}`}>
                        <button
                          type="button"
                          onClick={() => onCellClick(e.id, d, nextStatus(status))}
                          title={`${e.name} — ${d.weekday} ${d.day}: ${status ? STATUS_LABEL[status] : "not marked"}`}
                          aria-label={`${e.name}, day ${d.day}, ${status ? STATUS_LABEL[status] : "not marked"}`}
                          className={`h-6 w-6 rounded text-[10px] font-semibold transition-colors ${
                            status ? STATUS_CLS[status] : "text-slate-700 hover:bg-white/[0.06]"
                          }`}
                        >
                          {status ?? "·"}
                        </button>
                      </td>
                    );
                  })}
                  {(["P", "A", "S", "H", "LW", "SL"] as Status[]).map((s) => (
                    <td key={s} className="px-0 py-1.5 text-center tabular-nums text-slate-400">
                      {totals[s] ?? 0}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Add employee ──────────────────────────────────────────────────────────────

function AddEmployee({
  groups, onClose, onAdded,
}: {
  groups: string[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [name, setName]   = useState("");
  const [group, setGroup] = useState(groups[0] ?? "E-Safe Enterprises");
  const [newGroup, setNewGroup] = useState("");
  const [err, setErr]     = useState<string | null>(null);
  const [busy, setBusy]   = useState(false);

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api("/api/v1/attendance/employees", {
        method: "POST",
        json: { name: name.trim(), employee_group: (newGroup.trim() || group) },
      });
      onAdded();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-surface-border bg-[#0f1419] p-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-400">Name <span className="text-red-400">*</span></label>
          <input
            type="text" required value={name} onChange={(e) => setName(e.target.value)} autoFocus
            placeholder="e.g. Hema Ram Gehlot"
            className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white placeholder-slate-600 focus:border-accent focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-400">Sheet / contractor</label>
          <select
            value={group} onChange={(e) => setGroup(e.target.value)} disabled={!!newGroup.trim()}
            className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white focus:border-accent focus:outline-none disabled:opacity-50"
          >
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-400">…or a new one</label>
          <input
            type="text" value={newGroup} onChange={(e) => setNewGroup(e.target.value)}
            placeholder="e.g. New Contractor"
            className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white placeholder-slate-600 focus:border-accent focus:outline-none"
          />
        </div>
      </div>
      {err && <p className="mt-3 text-xs text-red-400" role="alert">{err}</p>}
      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={busy || !name.trim()}
          className="rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50">
          {busy ? "Adding…" : "Add to roster"}
        </button>
        <button type="button" onClick={onClose}
          className="rounded-lg border border-surface-border px-4 py-2 text-xs text-slate-400 hover:text-white">
          Cancel
        </button>
      </div>
    </form>
  );
}

// ── Employee analytics ────────────────────────────────────────────────────────

type Analytics = {
  employee: { id: number; name: string; employee_group: string; active: boolean };
  from_date: string;
  to_date: string;
  total_days: number;
  working_days: number;
  present_days: number;
  absent_days: number;
  sick_leave_days: number;
  leave_with_pay_days: number;
  sunday_days: number;
  holiday_days: number;
  unmarked_days: number;
  not_came_days: number;
  attendance_pct: number;
};

type RangePreset = "this_month" | "last_3_months" | "this_year" | "all_time" | "custom";

function presetRange(preset: RangePreset): { from: string; to: string } {
  const today = new Date();
  const to = todayIso();
  switch (preset) {
    case "this_month":
      return { from: `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`, to };
    case "last_3_months": {
      const d = new Date(today.getFullYear(), today.getMonth() - 3, today.getDate());
      return { from: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, to };
    }
    case "all_time":
      return { from: "2000-01-01", to };
    case "this_year":
    default:
      return { from: `${today.getFullYear()}-01-01`, to };
  }
}

function EmployeeAnalytics({
  employees, onClose,
}: {
  employees: Array<{ id: number; name: string; employee_group: string }>;
  onClose: () => void;
}) {
  const [employeeId, setEmployeeId] = useState<number | null>(employees[0]?.id ?? null);
  const [preset, setPreset] = useState<RangePreset>("this_year");
  const [range, setRange]   = useState(() => presetRange("this_year"));
  const [data, setData]     = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr]       = useState<string | null>(null);

  useEffect(() => {
    if (!employeeId) return;
    setLoading(true);
    setErr(null);
    api<Analytics>(`/api/v1/attendance/analytics/${employeeId}?from_date=${range.from}&to_date=${range.to}`)
      .then((d) => { setData(d); setLoading(false); })
      .catch((e) => { setErr(e.message); setLoading(false); });
  }, [employeeId, range]);

  const applyPreset = (p: RangePreset) => {
    setPreset(p);
    if (p !== "custom") setRange(presetRange(p));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-xl border border-surface-border bg-[#0f1419] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Employee attendance analytics</h2>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-white" aria-label="Close">✕</button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-400">Employee</label>
            <select
              value={employeeId ?? ""} onChange={(e) => setEmployeeId(Number(e.target.value))}
              className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white focus:border-accent focus:outline-none"
            >
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.name} — {e.employee_group}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-400">Range</label>
            <select
              value={preset} onChange={(e) => applyPreset(e.target.value as RangePreset)}
              className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white focus:border-accent focus:outline-none"
            >
              <option value="this_month">This month</option>
              <option value="last_3_months">Last 3 months</option>
              <option value="this_year">This year</option>
              <option value="all_time">All time</option>
              <option value="custom">Custom</option>
            </select>
          </div>
        </div>

        {preset === "custom" && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">From</label>
              <input type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
                className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white focus:border-accent focus:outline-none" />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">To</label>
              <input type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
                className="w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white focus:border-accent focus:outline-none" />
            </div>
          </div>
        )}

        <div className="mt-4">
          {!employeeId ? (
            <p className="py-8 text-center text-sm text-slate-600">No employees on the roster yet.</p>
          ) : loading ? (
            <div className="h-40 animate-pulse rounded-lg bg-white/[0.04]" />
          ) : err ? (
            <p className="text-sm text-red-400" role="alert">⚠ {err}</p>
          ) : data ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-surface-border bg-white/[0.02] p-4 text-center">
                <p className="text-3xl font-bold text-white">{data.attendance_pct}%</p>
                <p className="mt-1 text-xs text-slate-500">
                  Came {data.present_days} of {data.working_days} working day{data.working_days === 1 ? "" : "s"}
                  {" "}({data.from_date} → {data.to_date})
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                <Stat label="Present" value={data.present_days} cls="text-green-400" />
                <Stat label="Did not come" value={data.not_came_days} cls="text-red-400" />
                <Stat label="Absent" value={data.absent_days} cls="text-red-400" />
                <Stat label="Sick leave" value={data.sick_leave_days} cls="text-fuchsia-400" />
                <Stat label="Leave w/ pay" value={data.leave_with_pay_days} cls="text-teal-400" />
                <Stat label="Unmarked" value={data.unmarked_days} cls="text-slate-400" />
                <Stat label="Sundays" value={data.sunday_days} cls="text-slate-500" />
                <Stat label="Holidays" value={data.holiday_days} cls="text-amber-400" />
                <Stat label="Total days" value={data.total_days} cls="text-slate-500" />
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, cls }: { label: string; value: number; cls: string }) {
  return (
    <div className="rounded-lg border border-surface-border/60 px-3 py-2">
      <p className={`text-lg font-semibold tabular-nums ${cls}`}>{value}</p>
      <p className="text-[10px] text-slate-500">{label}</p>
    </div>
  );
}
