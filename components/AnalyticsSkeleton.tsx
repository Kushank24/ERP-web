"use client";

/**
 * Placeholder shown while an analytics view's chart bundle loads.
 *
 * The analytics pages pull in recharts, which is ~195 kB of the route's
 * JavaScript. Loading it lazily keeps it out of the initial page bundle, so
 * this stands in for the one frame between mount and the charts arriving.
 */
export default function AnalyticsSkeleton() {
  return (
    <div className="animate-pulse space-y-4 p-6" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading analytics…</span>
      <div className="h-8 w-56 rounded bg-gray-200" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 rounded-lg bg-gray-200" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="h-72 rounded-lg bg-gray-200" />
        <div className="h-72 rounded-lg bg-gray-200" />
      </div>
    </div>
  );
}
