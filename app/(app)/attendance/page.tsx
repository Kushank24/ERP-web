"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";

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

  const load = useCallback((m: string) => {
    setLoading(true);
    setError(null);
    api<Grid>(`/api/v1/attendance?month=${m}`)
      .then((g) => { setGrid(g); setLoading(false); })
      .catch((e) => { setError(e.message); setLoading(false); });
  }, []);

  useEffect(() => { load(month); }, [month, load]);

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

  const markRestPresent = useCallback((day: Day) => {
    const marks = allEmployees
      .filter((e) => !e.marks[String(day.day)])
      .map((e) => ({ employee_id: e.id, attendance_date: day.date, status: "P" as Status }));
    bulkMark(marks, `Day ${day.day} — remaining marked present`);
  }, [allEmployees, bulkMark]);

  const today = todayIso();
  const todayInView = grid?.days.find((d) => d.date === today);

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
          <button
            type="button" onClick={fillSundays}
            className="rounded-lg border border-surface-border px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-accent hover:text-accent"
          >
            Fill Sundays
          </button>
          <button
            type="button" onClick={() => setAdding(true)}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            Add employee
          </button>
        </div>
      </div>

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
