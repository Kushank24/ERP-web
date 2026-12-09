function Pulse({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={`animate-pulse rounded-xl bg-surface-border/30 ${className}`} style={style} />;
}

export default function LinkedInMarketingLoading() {
  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="space-y-2">
        <Pulse className="h-8 w-56" />
        <Pulse className="h-4 w-72" />
      </div>

      {/* Connection card */}
      <Pulse className="h-16 w-full rounded-xl" />

      {/* Compose card */}
      <div className="rounded-xl border border-surface-border bg-surface-card p-6 space-y-4">
        <Pulse className="h-5 w-32" />
        <Pulse className="h-28 w-full rounded-lg" />
        <div className="flex justify-end gap-3">
          <Pulse className="h-9 w-32 rounded-lg" />
          <Pulse className="h-9 w-32 rounded-lg" />
        </div>
      </div>

      {/* Post list */}
      <div className="rounded-xl border border-surface-border overflow-hidden">
        <div className="border-b border-surface-border px-4 py-3 flex gap-6">
          {[160, 80, 96, 80].map((w, i) => (
            <Pulse key={i} className="h-3 rounded" style={{ width: w }} />
          ))}
        </div>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="border-b border-surface-border/60 px-4 py-4 flex gap-6 items-center">
            {[200, 72, 96, 48].map((w, j) => (
              <Pulse key={j} className="h-3.5 rounded" style={{ width: w }} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
