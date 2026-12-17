import { FileDown, HeartPulse, KeyRound, MapPin, Pencil, Phone, Plus, Search, ShieldCheck, ShieldOff, Upload, UserCheck, UserRound, Users as UsersIcon } from 'lucide-react';
import RichTable, { StatTiles, StatusChip, TitleCell } from '../../components/RichTable';
import PageHeader from '../../components/PageHeader';
import { useEffect, useMemo, useState } from 'react';
import { api, download } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { useActivities, useJamiats } from '../../hooks';
import Alert from '../../components/Alert';
import Modal from '../../components/Modal';
import PasswordInput from '../../components/PasswordInput';
import BulkUpload from '../../components/BulkUpload';
import { useLive } from '../../live';
import HifzAccessEditor, { hifzFromUser, hifzToApi } from '../../components/HifzAccessEditor';
import LimitedAccessEditor, { grantFromApi, grantProblem, grantSummary, grantToApi, newGrant } from '../../components/LimitedAccessEditor';

/**
 * Step shown when picked Jamiats are already held by other JCs. Per Jamiat the Super Admin chooses:
 * transfer (removed from the other JC), or share with full access, or share with limited access.
 */
function ConflictStep({ conflicts, userName, activities, busy, error, onBack, onConfirm }) {
  // One row per Jamiat (a Jamiat can already be shared by several JCs).
  const byJamiat = useMemo(() => {
    const map = new Map();
    for (const c of conflicts) {
      if (!map.has(c.jamiatId)) map.set(c.jamiatId, { _id: c.jamiatId, name: c.jamiatName, holders: [] });
      map.get(c.jamiatId).holders.push(c);
    }
    return [...map.values()];
  }, [conflicts]);

  // jamiatId -> { action: 'transfer' | 'share', share: 'full' | 'limited', grant }
  const [choices, setChoices] = useState({});
  const [localError, setLocalError] = useState('');
  const setChoice = (id, patch) => setChoices((c) => ({ ...c, [id]: { ...c[id], ...patch } }));
  const who = userName || 'this user';

  const confirm = () => {
    setLocalError('');
    for (const j of byJamiat) {
      const c = choices[j._id];
      if (!c?.action) return setLocalError(`Choose Transfer or Share for ${j.name}`);
      if (c.action === 'share' && !c.share) return setLocalError(`Choose Full or Limited access for ${j.name}`);
      if (c.action === 'share' && c.share === 'limited') {
        const problem = grantProblem(c.grant);
        if (problem) return setLocalError(problem);
      }
    }
    onConfirm(byJamiat.map((j) => ({ jamiat: j, ...choices[j._id] })));
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        These Jamiats are already assigned to another JC. Choose what should happen for <b>{who}</b>:
      </p>
      {byJamiat.map((j) => {
        const c = choices[j._id] || {};
        const holders = j.holders.map((h) => h.userName).join(', ');
        return (
          <div key={j._id} className="rounded-md border border-amber-300 bg-amber-50/60 p-4 text-sm">
            <div className="mb-2">
              <b>{j.name}</b> is assigned to{' '}
              {j.holders.map((h, i) => (
                <span key={h.userId}>
                  {i > 0 && ', '}
                  <b>{h.userName}</b> ({h.userMobile})
                </span>
              ))}
            </div>
            <div className="space-y-1">
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  className="mt-1"
                  name={`a-${j._id}`}
                  checked={c.action === 'transfer'}
                  onChange={() => setChoice(j._id, { action: 'transfer' })}
                />
                <span>
                  <b>Transfer</b> — remove {j.name} from {holders} and give it to {who}. {holders} will no longer see its
                  entries.
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  className="mt-1"
                  name={`a-${j._id}`}
                  checked={c.action === 'share'}
                  onChange={() => setChoice(j._id, { action: 'share' })}
                />
                <span>
                  <b>Share</b> — {holders} keep{j.holders.length === 1 ? 's' : ''} full access and {who} also works on {j.name}.
                </span>
              </label>
            </div>

            {c.action === 'share' && (
              <div className="ml-6 mt-3 space-y-1 border-l-2 border-amber-300 pl-3">
                <label className="flex items-start gap-2">
                  <input
                    type="radio"
                    className="mt-1"
                    name={`s-${j._id}`}
                    checked={c.share === 'full'}
                    onChange={() => setChoice(j._id, { share: 'full' })}
                  />
                  <span>
                    <b>Full access</b> — all activities, Report and Follow-up, everything a JC can do.
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input
                    type="radio"
                    className="mt-1"
                    name={`s-${j._id}`}
                    checked={c.share === 'limited'}
                    onChange={() => setChoice(j._id, { share: 'limited', grant: c.grant || newGrant(j) })}
                  />
                  <span>
                    <b>Limited access</b> — only chosen activities / categories, with chosen permissions.
                  </span>
                </label>
                {c.share === 'limited' && c.grant && (
                  <div className="pt-2">
                    <LimitedAccessEditor value={c.grant} activities={activities} onChange={(grant) => setChoice(j._id, { grant })} />
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      <Alert>{localError || error}</Alert>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onBack} disabled={busy}>
          Back
        </button>
        <button type="button" className="btn-primary" onClick={confirm} disabled={busy}>
          {busy ? 'Saving…' : 'Confirm & save'}
        </button>
      </div>
    </div>
  );
}

/**
 * Popup shown when a Jamiat nobody holds is ticked: give the JC full access, or limited access
 * (chosen activities / categories, modules, permissions, optional end date).
 */
function AccessChoice({ jamiat, grant: existing, userName, activities, onCancel, onConfirm }) {
  const [share, setShare] = useState(existing ? 'limited' : '');
  const [grant, setGrant] = useState(existing || newGrant(jamiat));
  const [error, setError] = useState('');
  const who = userName || 'this user';

  const confirm = () => {
    if (!share) return setError('Choose Full or Limited access');
    if (share === 'limited') {
      const problem = grantProblem(grant);
      if (problem) return setError(problem);
    }
    onConfirm(share, grant);
  };

  return (
    <Modal title={`Access to ${jamiat.name}`} onClose={onCancel} wide>
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          What should <b>{who}</b> be able to do in <b>{jamiat.name}</b>?
        </p>
        <label className="flex items-start gap-2">
          <input type="radio" className="mt-1" name="access" checked={share === 'full'} onChange={() => setShare('full')} />
          <span>
            <b>Full access</b> — all activities, Report and Follow-up, everything a JC can do.
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="radio" className="mt-1" name="access" checked={share === 'limited'} onChange={() => setShare('limited')} />
          <span>
            <b>Limited access</b> — only chosen activities / categories, with chosen permissions.
          </span>
        </label>
        {share === 'limited' && (
          <div className="ml-6 border-l-2 border-brand-200 pl-3 pt-1">
            <LimitedAccessEditor value={grant} activities={activities} onChange={setGrant} />
          </div>
        )}
        <Alert>{error}</Alert>
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
          <button type="button" className="btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={confirm}>
            OK
          </button>
        </div>
      </div>
    </Modal>
  );
}

function UserForm({ initial, users, onSaved, onCancel }) {
  const { user: me } = useAuth();
  const allJamiats = useJamiats();
  const activities = useActivities('', { activeOnly: true });
  const isSelf = initial?._id === me._id;

  // Jamiat id -> names of the other active JCs holding it with full access (several when shared).
  const owners = useMemo(() => {
    const map = new Map();
    users
      .filter((u) => u.role === 'JC' && u.isActive && u._id !== initial?._id)
      .forEach((u) => u.jamiats.forEach((j) => map.set(j._id, [...(map.get(j._id) || []), u.name])));
    return map;
  }, [users, initial]);
  const [conflicts, setConflicts] = useState(null);

  const [form, setForm] = useState({
    name: initial?.name || '',
    mobile: initial?.mobile || '',
    password: '',
    role: initial?.role || 'JC',
    isActive: initial?.isActive ?? true,
  });
  const [jamiats, setJamiats] = useState(new Set((initial?.jamiats || []).map((j) => j._id)));
  // Limited access (created in the access popup or the conflict step, edited / removed here).
  const [limited, setLimited] = useState((initial?.limitedAccess || []).filter((g) => g.jamiat).map(grantFromApi));
  const [editingGrant, setEditingGrant] = useState(null); // Jamiat id whose grant is open for editing
  const [picking, setPicking] = useState(null); // { jamiat, grant } while the Full / Limited popup is open
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Extra Hifz Us Sehhat access (whole Jamiats or particular Jamaats).
  const [hifz, setHifz] = useState(() => hifzFromUser(initial));

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const limitedIds = new Set(limited.map((g) => g.jamiat));

  const toggleJamiat = (id) => {
    const adding = !jamiats.has(id);
    // A Jamiat nobody else holds: ask Full or Limited now. (Jamiats held by others are asked
    // Transfer / Share on save.)
    if (adding && !owners.has(id)) {
      const jamiat = allJamiats.find((j) => j._id === id);
      setPicking({ jamiat, grant: limited.find((g) => g.jamiat === id) || null });
      return;
    }
    setJamiats((s) => {
      const next = new Set(s);
      adding ? next.add(id) : next.delete(id);
      return next;
    });
    // Full access replaces limited access to the same Jamiat.
    if (adding && limitedIds.has(id)) setLimited((l) => l.filter((g) => g.jamiat !== id));
  };

  const confirmPick = (share, grant) => {
    const id = picking.jamiat._id;
    if (share === 'full') {
      setJamiats((s) => new Set(s).add(id));
      setLimited((l) => l.filter((g) => g.jamiat !== id));
    } else {
      setLimited((l) => (l.some((g) => g.jamiat === id) ? l.map((g) => (g.jamiat === id ? grant : g)) : [...l, grant]));
    }
    setPicking(null);
  };

  const updateGrant = (grant) => setLimited((l) => l.map((g) => (g.jamiat === grant.jamiat ? grant : g)));
  const removeGrant = (id) => setLimited((l) => l.filter((g) => g.jamiat !== id));

  const visible = allJamiats.filter((j) => j.name.toLowerCase().includes(search.toLowerCase()));

  /** Saves the user; `decisions` come from the conflict step. */
  const save = async (decisions = []) => {
    setError('');
    const isJc = form.role === 'JC';
    const fullIds = new Set(jamiats);
    let grants = limited;
    const resolutions = {};
    for (const d of decisions) {
      if (d.action === 'transfer') resolutions[d.jamiat._id] = 'transfer';
      else if (d.share === 'full') resolutions[d.jamiat._id] = 'share';
      else {
        // Limited sharing: not a full Jamiat but a limited grant.
        fullIds.delete(d.jamiat._id);
        grants = [...grants.filter((g) => g.jamiat !== d.jamiat._id), d.grant];
      }
    }
    if (isJc) {
      for (const g of grants) {
        const problem = grantProblem(g);
        if (problem) return setError(problem);
      }
    }

    const hifzFields = hifzToApi(hifz, fullIds, Object.fromEntries(allJamiats.map((j) => [j._id, j.name])));
    if (isJc && hifzFields.error) return setError(hifzFields.error);

    setBusy(true);
    const body = {
      ...form,
      jamiats: isJc ? [...fullIds] : [],
      limitedAccess: isJc ? grants.map(grantToApi) : [],
      ...(isJc ? hifzFields : { hifzJamiats: [], hifzJamaats: [] }),
      resolutions,
    };
    if (initial && !body.password) delete body.password;
    try {
      const d = initial ? await api.put(`/users/${initial._id}`, body) : await api.post('/users', body);
      onSaved(d.user);
    } catch (err) {
      if (err.data?.code === 'JAMIAT_CONFLICT') setConflicts(err.data.conflicts);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e) => {
    e.preventDefault();
    setConflicts(null);
    save();
  };

  if (conflicts) {
    return (
      <ConflictStep
        conflicts={conflicts}
        userName={form.name}
        activities={activities}
        busy={busy}
        error={error}
        onBack={() => {
          setConflicts(null);
          setError('');
        }}
        onConfirm={save}
      />
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {picking && (
        <AccessChoice
          jamiat={picking.jamiat}
          grant={picking.grant}
          userName={form.name}
          activities={activities}
          onCancel={() => setPicking(null)}
          onConfirm={confirmPick}
        />
      )}
      <Alert>{error}</Alert>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label">Name *</label>
          <input className="input" value={form.name} onChange={set('name')} required />
        </div>
        <div>
          <label className="label">Mobile *</label>
          <input className="input" inputMode="tel" placeholder="10 digits, +91 is removed" value={form.mobile} onChange={set('mobile')} required />
        </div>
        <div>
          <label className="label">{initial ? 'Reset password' : 'Password *'}</label>
          <PasswordInput
            autoComplete="new-password"
            placeholder={initial ? 'Leave blank to keep current' : 'Min 6 characters'}
            value={form.password}
            onChange={set('password')}
            required={!initial}
            minLength={6}
          />
        </div>
        <div>
          <label className="label">Role *</label>
          <select className="input" value={form.role} onChange={set('role')} disabled={isSelf}>
            <option value="JC">JC</option>
            <option value="SUPER_ADMIN">Super Admin</option>
          </select>
        </div>
      </div>

      {initial && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.isActive} onChange={set('isActive')} disabled={isSelf} />
          Active
        </label>
      )}

      {form.role === 'JC' && (
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="label mb-0">
              Jamiats (full access) <span className="font-normal text-slate-500">({jamiats.size} selected)</span>
            </label>
            <input className="input max-w-48 py-1" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="grid max-h-56 gap-1 overflow-y-auto rounded-md border border-slate-200 p-2 sm:grid-cols-2">
            {visible.map((j) => {
              const owner = owners.get(j._id);
              return (
                <label key={j._id} className="flex items-start gap-2 rounded px-2 py-1 text-sm hover:bg-slate-50">
                  <input type="checkbox" className="mt-1" checked={jamiats.has(j._id)} onChange={() => toggleJamiat(j._id)} />
                  <span>
                    <span className={owner ? 'text-slate-500' : ''}>{j.name}</span>
                    {!j.isActive && <span className="badge ml-1 bg-slate-100 text-slate-500">inactive</span>}
                    {owner && <span className="block text-xs text-amber-700">Assigned to {owner.join(', ')}</span>}
                    {limitedIds.has(j._id) && <span className="block text-xs text-brand-600">Has limited access (see below)</span>}
                  </span>
                </label>
              );
            })}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            All Jamaats of the selected Jamiats are assigned automatically. Ticking a Jamiat asks for full or limited
            access; one marked “Assigned to …” asks on save whether to transfer it or share it.
          </p>
        </div>
      )}

      {form.role === 'JC' && limited.length > 0 && (
        <div>
          <label className="label">Limited access</label>
          <ul className="space-y-2">
            {limited.map((g) => (
              <li key={g.jamiat} className="rounded-md border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <b>{g.jamiatName}</b>
                    {g.active === false && <span className="badge ml-2 bg-slate-100 text-slate-500">expired</span>}
                    <div className="text-xs text-slate-600">{grantSummary(g, activities)}</div>
                  </div>
                  <div className="whitespace-nowrap">
                    <button
                      type="button"
                      className="mr-1 link-action"
                      onClick={() => setEditingGrant(editingGrant === g.jamiat ? null : g.jamiat)}
                    >
                      {editingGrant === g.jamiat ? 'Done' : 'Edit'}
                    </button>
                    <button type="button" className="link-danger" onClick={() => removeGrant(g.jamiat)}>
                      Remove
                    </button>
                  </div>
                </div>
                {editingGrant === g.jamiat && (
                  <div className="mt-2">
                    <LimitedAccessEditor value={g} activities={activities} onChange={updateGrant} />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-slate-500">Changes here are saved when you click Update.</p>
        </div>
      )}

      {form.role === 'JC' && (
        <div>
          <label className="label">
            Hifz Us Sehhat access <span className="font-normal text-slate-500">(Jamiats / Jamaats on the Hifz Us Sehhat list)</span>
          </label>
          <HifzAccessEditor value={hifz} onChange={setHifz} fullIds={jamiats} initialUser={initial} />
          <p className="mt-1 text-xs text-slate-500">
            JCs get Hifz Us Sehhat automatically for their full-access Jamiats. Tick a Jamiat here to give this user Hifz Us
            Sehhat for all its listed Jamaats or only particular ones (Report / Follow-up access is not changed).
          </p>
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Update' : 'Create user'}</button>
      </div>
    </form>
  );
}

export default function Users() {
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [loaded, setLoaded] = useState(false);
  const { user: me } = useAuth();
  const activities = useActivities('');

  const load = () =>
    api
      .get('/users')
      .then((d) => setUsers(d.users))
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true));

  useEffect(() => {
    load();
  }, []);

  useLive(['users', 'masters', 'activities'], () => load());

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.mobile.includes(q) ||
        u.jamiats.some((j) => j.name.toLowerCase().includes(q)) ||
        (u.limitedAccess || []).some((g) => g.jamiat?.name.toLowerCase().includes(q))
    );
  }, [users, search]);

  const jcs = users.filter((u) => u.role === 'JC');
  const hasAnyAccess = (u) => u.jamiats.length || u.limitedAccess?.length || u.hifzJamiats?.length || u.hifzJamaats?.length;
  const shown = filtered.filter((u) =>
    roleFilter === 'JC' ? u.role === 'JC' : roleFilter === 'SUPER_ADMIN' ? u.role === 'SUPER_ADMIN' : roleFilter === 'inactive' ? !u.isActive : true
  );

  const columns = [
    {
      key: 'user',
      label: 'User',
      primary: true,
      render: (u) => (
        <TitleCell
          name={u.name}
          title={
            <>
              {u.name}
              {u._id === me._id && <span className="badge ml-2 bg-accent-50 text-accent-700">You</span>}
            </>
          }
          subtitle={
            <span className="inline-flex items-center gap-1">
              <Phone className="h-3 w-3" /> {u.mobile}
            </span>
          }
          dim={!u.isActive}
        />
      ),
    },
    {
      key: 'role',
      label: 'Role',
      render: (u) =>
        u.role === 'SUPER_ADMIN' ? (
          <span className="badge bg-violet-50 text-violet-700">
            <ShieldCheck className="h-3 w-3" /> Super Admin
          </span>
        ) : (
          <span className="badge bg-sky-50 text-sky-700">
            <UserRound className="h-3 w-3" /> JC
          </span>
        ),
    },
    {
      key: 'access',
      label: 'Access',
      render: (u) => {
        if (u.role === 'SUPER_ADMIN') return <span className="text-sm text-slate-400">Everything</span>;
        if (!hasAnyAccess(u))
          return (
            <span className="badge bg-amber-50 text-amber-700">
              <ShieldOff className="h-3 w-3" /> No access
            </span>
          );
        const limited = (u.limitedAccess || []).filter((g) => g.jamiat);
        const hifz = (u.hifzJamiats?.length || 0) + (u.hifzJamaats?.length || 0);
        return (
          <div className="flex flex-wrap justify-end gap-1 md:justify-start">
            {u.jamiats.slice(0, 2).map((j) => (
              <span key={j._id} className="badge bg-teal-50 text-teal-700">
                <MapPin className="h-3 w-3" /> {j.name}
              </span>
            ))}
            {u.jamiats.length > 2 && <span className="badge bg-slate-100 text-slate-600">+{u.jamiats.length - 2} more</span>}
            {limited.length > 0 && (
              <span className="badge bg-sky-50 text-sky-700" title={limited.map((g) => g.jamiat.name).join(', ')}>
                <KeyRound className="h-3 w-3" /> {limited.length} limited
              </span>
            )}
            {hifz > 0 && (
              <span className="badge bg-rose-50 text-rose-700" title="Extra Hifz Us Sehhat access">
                <HeartPulse className="h-3 w-3" /> {hifz} Hifz
              </span>
            )}
          </div>
        );
      },
    },
    { key: 'status', label: 'Status', render: (u) => <StatusChip active={u.isActive} /> },
  ];

  const details = (u) => {
    if (u.role !== 'JC' || !hasAnyAccess(u)) return null;
    const limited = (u.limitedAccess || []).filter((g) => g.jamiat);
    const hifz = [...(u.hifzJamiats || []).map((j) => ({ ...j, whole: true })), ...(u.hifzJamaats || [])];
    const Section = ({ icon: Icon, title, children }) => (
      <div>
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
          <Icon className="h-3.5 w-3.5" /> {title}
        </div>
        {children}
      </div>
    );
    return (
      <div className="grid gap-5 lg:grid-cols-3">
        <Section icon={MapPin} title={`Full access (${u.jamiats.length})`}>
          {u.jamiats.length ? (
            <div className="flex flex-wrap gap-1.5">
              {u.jamiats.map((j) => (
                <span key={j._id} className="badge bg-teal-50 text-teal-700">{j.name}</span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-400">None</p>
          )}
        </Section>
        <Section icon={KeyRound} title={`Limited access (${limited.length})`}>
          {limited.length ? (
            <ul className="space-y-2">
              {limited.map((g) => (
                <li key={g.jamiat._id} className="text-sm">
                  <span className={`font-semibold ${g.active ? 'text-slate-800' : 'text-slate-400 line-through'}`}>{g.jamiat.name}</span>
                  {!g.active && <span className="badge ml-1.5 bg-slate-100 text-slate-500">expired</span>}
                  <div className="text-xs text-slate-500">{grantSummary(grantFromApi(g), activities)}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-400">None</p>
          )}
        </Section>
        <Section icon={HeartPulse} title={`Extra Hifz Us Sehhat (${hifz.length})`}>
          {hifz.length ? (
            <div className="flex flex-wrap gap-1.5">
              {hifz.map((x) => (
                <span key={x._id} className="badge bg-rose-50 text-rose-700">
                  {x.name}
                  {x.whole ? ' (Jamiat)' : ''}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-400">None</p>
          )}
        </Section>
      </div>
    );
  };

  return (
    <div>
      <PageHeader icon={UsersIcon} title="Users" subtitle="Create users and assign Jamiats">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="input pl-10" placeholder="Search name, mobile, Jamiat" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <button
            className="btn-secondary whitespace-nowrap"
            title="Blank Excel format with an example sheet"
            onClick={() => download('/users/bulk/template', 'Users_upload_format.xlsx').catch((e) => setError(e.message))}
          >
            <FileDown /> Download format
          </button>
          <button className="btn-secondary whitespace-nowrap" onClick={() => setEditing('bulk')}><Upload /> Bulk upload</button>
          <button className="btn-primary whitespace-nowrap" onClick={() => setEditing('new')}><Plus /> Add User</button>
      </PageHeader>
      <Alert>{error}</Alert>

      <StatTiles
        tiles={[
          { icon: UsersIcon, label: 'Total users', value: loaded ? users.length : undefined, tone: 'teal' },
          { icon: UserCheck, label: 'Active JCs', value: loaded ? jcs.filter((u) => u.isActive).length : undefined, tone: 'sky' },
          { icon: ShieldCheck, label: 'Super Admins', value: loaded ? users.length - jcs.length : undefined, tone: 'violet' },
          { icon: ShieldOff, label: 'JCs without access', value: loaded ? jcs.filter((u) => !hasAnyAccess(u)).length : undefined, tone: 'amber' },
        ]}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="chip-group" role="group" aria-label="Show">
          {[
            ['', 'All'],
            ['JC', 'JCs'],
            ['SUPER_ADMIN', 'Super Admins'],
            ['inactive', 'Inactive'],
          ].map(([v, label]) => (
            <button key={v} type="button" aria-pressed={roleFilter === v} onClick={() => setRoleFilter(v)}>
              {label}
            </button>
          ))}
        </div>
        <span className="text-sm text-slate-500">
          {shown.length} user{shown.length === 1 ? '' : 's'}
        </span>
      </div>

      <RichTable
        rows={shown}
        loading={!loaded}
        columns={columns}
        details={details}
        empty={{ icon: UsersIcon, title: 'No users found', text: 'Try another search or filter, or add a user.' }}
        actions={(u) => (
          <button type="button" className="icon-btn" onClick={() => setEditing(u)} title="Edit user" aria-label={`Edit ${u.name}`}>
            <Pencil />
          </button>
        )}
      />

      {editing === 'bulk' && (
        <Modal title="Bulk upload users (Excel)" onClose={() => setEditing(null)} wide>
          <BulkUpload
            endpoint="/users"
            templateName="Users_upload_format.xlsx"
            columnsHint="Name | Mobile | Password | Jamiat"
            notes={[
              'Every user is added as a JC.',
              'Several Jamiats in one cell are separated by commas, e.g. "Surat, Nasik". Leave Jamiat empty to add a user without access.',
              'Rows with an existing mobile, an unknown Jamiat, or a Jamiat already assigned to another JC are not saved and are listed at the end.',
            ]}
            failedColumns={[
              { key: 'name', label: 'Name' },
              { key: 'mobile', label: 'Mobile' },
              { key: 'jamiat', label: 'Jamiat' },
            ]}
            onDone={load}
          />
        </Modal>
      )}

      {editing && editing !== 'bulk' && (
        <Modal title={editing === 'new' ? 'Add User' : 'Edit User'} onClose={() => setEditing(null)} wide>
          <UserForm
            initial={editing === 'new' ? null : editing}
            users={users}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              load();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
