import { Settings as SettingsIcon } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import Alert from '../../components/Alert';
import { useLive } from '../../live';

/** Super Admin settings: which parts of the JC portal are shown. */
export default function Settings() {
  const [saved, setSaved] = useState(null); // last saved values
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    api
      .get('/settings/portal')
      .then((d) => {
        setSaved(d.portal);
        setForm(d.portal);
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);
  // Changed in another tab / by another Super Admin.
  useLive(['settings'], () => !busy && load());

  const changed = form && saved && (form.showReport !== saved.showReport || form.showFollowUp !== saved.showFollowUp);

  const onSave = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const d = await api.put('/settings/portal', form);
      setSaved(d.portal);
      setForm(d.portal);
      setNotice('Settings saved. JCs see the change right away.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const options = [
    { key: 'showReport', label: 'Show Report', hint: 'When off, JCs do not see the Report tab and cannot add or edit reports.' },
    {
      key: 'showFollowUp',
      label: 'Show Follow-up',
      hint: 'When off, JCs do not see the Follow-up tab (and Follow-up Bulk) and cannot add or edit follow-ups.',
    },
  ];

  return (
    <div className="max-w-2xl">
      <PageHeader icon={SettingsIcon} title="Settings" subtitle="What JCs see in their portal. Nothing is deleted: turning a tab back on shows all its data again." />
      <Alert>{error}</Alert>
      <Alert type="success">{notice}</Alert>
      {!form ? (
        <p className="card p-6 text-sm text-slate-500">Loading…</p>
      ) : (
        <form onSubmit={onSave} className="card divide-y divide-slate-100">
          <div className="px-5 py-4 text-sm font-bold text-slate-800">JC portal</div>
          {options.map((o) => (
            <label key={o.key} className="flex cursor-pointer items-start gap-3 px-5 py-4">
              <input
                type="checkbox"
                className="switch mt-0.5"
                checked={form[o.key]}
                onChange={(e) => {
                  setForm((f) => ({ ...f, [o.key]: e.target.checked }));
                  setNotice('');
                }}
              />
              <span>
                <span className="block text-sm font-medium text-slate-800">{o.label}</span>
                <span className="block text-xs text-slate-500">{o.hint}</span>
              </span>
            </label>
          ))}
          <div className="px-5 py-3 text-xs text-slate-500">
            “Ready for Report” is shown only when both Report and Follow-up are on. The Super Admin pages and the public activity dashboards
            are not affected.
          </div>
          <div className="flex justify-end gap-2 px-5 py-3">
            <button type="button" className="btn-secondary" disabled={!changed || busy} onClick={() => setForm(saved)}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={!changed || busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
