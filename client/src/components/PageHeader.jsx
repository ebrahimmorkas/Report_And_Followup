/** Page title with an icon tile, optional subtitle and action buttons (wrap below on phones). */
export default function PageHeader({ icon: Icon, title, subtitle, children }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
      <div className="flex min-w-0 items-center gap-4">
        {Icon && (
          <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-grad text-on-grad shadow-glow">
            <Icon className="h-6 w-6" />
            <span className="absolute -right-1 -bottom-1 h-3.5 w-3.5 rounded-full border-2 border-canvas bg-accent-400" />
          </div>
        )}
        <div className="min-w-0">
          <h1 className="page-title">{title}</h1>
          {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
        </div>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
