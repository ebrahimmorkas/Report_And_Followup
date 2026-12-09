/** Shown to a JC when the Super Admin has hidden this part of the portal (Settings). */
export default function NotAvailable({ title }) {
  return (
    <div className="card mx-auto mt-10 max-w-lg p-8 text-center">
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-2xl font-bold text-slate-500">!</div>
      <h1 className="text-lg font-semibold">{title} is not available</h1>
      <p className="mt-2 text-sm text-slate-600">The Super Admin has turned off {title} for now. Please contact the Super Admin if you need it.</p>
    </div>
  );
}
