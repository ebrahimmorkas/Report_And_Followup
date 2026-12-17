import { Building2, CheckCircle2, ChevronRight, Hash, Landmark, MapPin, Pencil, Plus, Search } from 'lucide-react';
import { Avatar, StatTiles } from '../../components/RichTable';
import PageHeader from '../../components/PageHeader';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, qs } from '../../api';
import Alert from '../../components/Alert';
import Modal from '../../components/Modal';
import { useLive } from '../../live';
import { HIFZ_CODES, hifzCodeName } from '../../hifzCodes';

/** Small modal form to add or rename a Jamiat/Jamaat. */
function NameForm({ label, initial, onSubmit, onCancel }) {
  const [name, setName] = useState(initial || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit(name);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Alert>{error}</Alert>
      <div>
        <label className="label">{label} name *</label>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy}>Save</button>
      </div>
    </form>
  );
}

/** Sets or removes a Jamaat's Hifz-us-Sehhat location code (four letters). */
function CodeForm({ jamaat, takenBy, onSubmit, onCancel }) {
  const [code, setCode] = useState(jamaat.code || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const value = code.trim().toUpperCase();
  const submit = async (e, v = value) => {
    e.preventDefault();
    if (v && !/^[A-Z]{4}$/.test(v)) return setError('The code must be four letters, e.g. INDA');
    setBusy(true);
    setError('');
    try {
      await onSubmit(v);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Alert>{error}</Alert>
      <p className="text-sm text-slate-600">
        Cases from the Hifz-us-Sehhat app with this location code are shown under <b>{jamaat.name}</b>. Changing or removing the code moves
        those cases too.
      </p>
      <div>
        <label className="label">Hifz-us-Sehhat code</label>
        <input
          className="input uppercase"
          list="hifz-codes"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          maxLength={4}
          placeholder="e.g. INDA"
          autoFocus
        />
        <datalist id="hifz-codes">
          {HIFZ_CODES.map(([c, name]) => (
            <option key={c} value={c}>{`${name}${takenBy[c] && takenBy[c] !== jamaat._id ? ' (already set on another Jamaat)' : ''}`}</option>
          ))}
        </datalist>
        {value && <p className="mt-1 text-xs text-slate-500">{hifzCodeName(value) ? `App location: ${hifzCodeName(value)}` : 'Not one of the 61 known app locations.'}</p>}
      </div>
      <div className="flex justify-between gap-2">
        <span>
          {jamaat.code && (
            <button type="button" className="btn-secondary text-red-600" disabled={busy} onClick={(e) => submit(e, '')}>
              Remove code
            </button>
          )}
        </span>
        <span className="flex gap-2">
          <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
          <button className="btn-primary" disabled={busy}>Save</button>
        </span>
      </div>
    </form>
  );
}

/** On / off switch with its label; flips Active / Inactive. */
const StatusToggle = ({ active, onClick, name }) => (
  <label className="inline-flex cursor-pointer items-center gap-2" title={active ? 'Active: click to make inactive' : 'Inactive: click to make active'}>
    <input type="checkbox" className="switch" checked={active} onChange={onClick} aria-label={`${name} active`} />
    <span className={`hidden w-14 text-xs font-semibold sm:inline ${active ? 'text-emerald-600' : 'text-slate-400'}`}>{active ? 'Active' : 'Inactive'}</span>
  </label>
);

/** Panel header: title, count and search + add. */
function PanelHead({ icon: Icon, title, sub, search, onSearch, onAdd, addLabel }) {
  return (
    <div className="space-y-3 border-b border-slate-200/80 p-4 dark:border-white/10">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-grad text-on-grad shadow-glow">
            <Icon className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-bold text-slate-900">{title}</h2>
            {sub && <div className="text-xs text-slate-500">{sub}</div>}
          </div>
        </div>
        {onAdd && (
          <button className="btn-primary shrink-0 py-2" onClick={onAdd}>
            <Plus /> {addLabel}
          </button>
        )}
      </div>
      {onSearch && (
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input pl-10" placeholder="Search…" value={search} onChange={(e) => onSearch(e.target.value)} />
        </div>
      )}
    </div>
  );
}

export default function Masters() {
  const [jamiats, setJamiats] = useState([]);
  const [selected, setSelected] = useState(null);
  const [jamaats, setJamaats] = useState([]);
  const [jamiatSearch, setJamiatSearch] = useState('');
  const [jamaatSearch, setJamaatSearch] = useState('');
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null); // { type: 'jamiat'|'jamaat'|'code', item? }
  const [loaded, setLoaded] = useState(false);
  const jamaatPanel = useRef(null);

  const loadJamiats = useCallback(
    () =>
      api
        .get('/masters/jamiats?withCounts=true')
        .then((d) => setJamiats(d.jamiats))
        .catch((e) => setError(e.message))
        .finally(() => setLoaded(true)),
    []
  );

  const loadJamaats = useCallback(() => {
    if (!selected) return setJamaats([]);
    api
      .get(`/masters/jamaats${qs({ jamiat: selected._id })}`)
      .then((d) => setJamaats(d.jamaats))
      .catch((e) => setError(e.message));
  }, [selected]);

  useEffect(() => {
    loadJamiats();
  }, [loadJamiats]);
  useEffect(() => {
    loadJamaats();
  }, [loadJamaats]);

  useLive(['masters'], () => {
    loadJamiats();
    loadJamaats();
  });

  const toggle = async (type, item) => {
    setError('');
    try {
      await api.put(`/masters/${type}s/${item._id}`, { isActive: !item.isActive });
      if (type === 'jamiat') {
        await loadJamiats();
        if (selected?._id === item._id) setSelected({ ...selected, isActive: !item.isActive });
      } else loadJamaats();
    } catch (e) {
      setError(e.message);
    }
  };

  const saveName = async (name) => {
    const { type, item } = modal;
    if (item) await api.put(`/masters/${type}s/${item._id}`, { name });
    else await api.post(`/masters/${type}s`, type === 'jamaat' ? { name, jamiat: selected._id } : { name });
    setModal(null);
    await loadJamiats();
    if (type === 'jamiat' && item && selected?._id === item._id) setSelected({ ...selected, name: name.trim().toUpperCase() });
    if (type === 'jamaat') loadJamaats();
  };

  const saveCode = async (code) => {
    await api.put(`/masters/jamaats/${modal.item._id}`, { code });
    setModal(null);
    loadJamaats();
  };
  // Codes in use on the Jamaats of the selected Jamiat (the server refuses codes used elsewhere).
  const takenBy = Object.fromEntries(jamaats.filter((j) => j.code).map((j) => [j.code, j._id]));

  const shownJamiats = jamiats.filter((j) => j.name.toLowerCase().includes(jamiatSearch.toLowerCase()));
  const shownJamaats = jamaats.filter((j) => j.name.toLowerCase().includes(jamaatSearch.toLowerCase()));

  const totalJamaats = jamiats.reduce((n, j) => n + (j.jamaatCount || 0), 0);
  const withCode = jamaats.filter((j) => j.code).length;
  const pick = (j) => {
    setSelected(j);
    setJamaatSearch('');
    // Phones: the Jamaats panel is below, bring it into view.
    if (window.matchMedia('(max-width: 1023px)').matches) setTimeout(() => jamaatPanel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  return (
    <div>
      <PageHeader
        icon={Landmark}
        title="Jamiat / Jamaat"
        subtitle="Master list. Inactive items are hidden from JCs when entering data. “Set code” gives a Jamaat its Hifz-us-Sehhat app location code."
      />
      <Alert>{error}</Alert>

      <StatTiles
        tiles={[
          { icon: Landmark, label: 'Jamiats', value: loaded ? jamiats.length : undefined, tone: 'teal' },
          { icon: CheckCircle2, label: 'Active Jamiats', value: loaded ? jamiats.filter((j) => j.isActive).length : undefined, tone: 'violet' },
          { icon: Building2, label: 'Jamaats', value: loaded ? totalJamaats : undefined, tone: 'sky' },
          { icon: Hash, label: selected ? `With Hifz code in ${selected.name}` : 'With Hifz code (pick a Jamiat)', value: selected ? `${withCode} / ${jamaats.length}` : undefined, tone: 'amber' },
        ]}
      />

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="card overflow-hidden">
          <PanelHead
            icon={Landmark}
            title="Jamiats"
            sub={`${jamiats.length} in total · click one to see its Jamaats`}
            search={jamiatSearch}
            onSearch={setJamiatSearch}
            onAdd={() => setModal({ type: 'jamiat' })}
            addLabel="Add"
          />
          <ul className="max-h-[65vh] space-y-1 overflow-y-auto p-2">
            {shownJamiats.map((j) => {
              const active = selected?._id === j._id;
              return (
                <li
                  key={j._id}
                  className={`group relative flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 transition ${
                    active ? 'bg-accent-50 ring-1 ring-accent-200 dark:bg-white/[0.06] dark:ring-white/10' : 'hover:bg-slate-50 dark:hover:bg-white/[0.03]'
                  } ${j.isActive ? '' : 'opacity-60'}`}
                  onClick={(e) => !e.target.closest('button, label, input') && pick(j)}
                >
                  {active && <span className="absolute inset-y-2 left-0 w-1 rounded-full bg-grad" />}
                  <Avatar name={j.name} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-slate-900">{j.name}</div>
                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      <Building2 className="h-3 w-3" /> {j.jamaatCount} Jamaat{j.jamaatCount === 1 ? '' : 's'}
                    </div>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => setModal({ type: 'jamiat', item: j })} title="Rename" aria-label={`Rename ${j.name}`}>
                    <Pencil />
                  </button>
                  <StatusToggle active={j.isActive} name={j.name} onClick={() => toggle('jamiat', j)} />
                  <ChevronRight className={`hidden h-4 w-4 shrink-0 transition sm:block ${active ? 'text-accent-500' : 'text-slate-300 group-hover:text-slate-400'}`} />
                </li>
              );
            })}
            {loaded && shownJamiats.length === 0 && <li className="p-8 text-center text-sm text-slate-400">No Jamiats</li>}
          </ul>
        </div>

        <div className="card overflow-hidden" ref={jamaatPanel}>
          {!selected ? (
            <div className="flex flex-col items-center p-12 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-50 to-accent-50 text-accent-500 ring-1 ring-accent-100">
                <Building2 className="h-7 w-7" />
              </div>
              <div className="font-bold text-slate-900">Pick a Jamiat</div>
              <p className="mt-1 text-sm text-slate-500">Its Jamaats are listed here, where you can rename them, set their Hifz-us-Sehhat code or switch them off.</p>
            </div>
          ) : (
            <>
              <PanelHead
                icon={Building2}
                title={`Jamaats in ${selected.name}`}
                sub={`${jamaats.length} Jamaat${jamaats.length === 1 ? '' : 's'} · ${withCode} with a Hifz code`}
                search={jamaatSearch}
                onSearch={setJamaatSearch}
                onAdd={() => setModal({ type: 'jamaat' })}
                addLabel="Add"
              />
              <ul className="max-h-[65vh] space-y-1 overflow-y-auto p-2">
                {shownJamaats.map((j) => (
                  <li key={j._id} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition hover:bg-slate-50 dark:hover:bg-white/[0.03] ${j.isActive ? '' : 'opacity-60'}`}>
                    <Avatar name={j.name} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-slate-900">{j.name}</div>
                      {j.code ? (
                        <div className="flex items-center gap-1 truncate text-xs text-slate-500" title="Hifz-us-Sehhat code">
                          <span className="badge bg-teal-50 font-mono text-teal-700">{j.code}</span>
                          {hifzCodeName(j.code) && (
                            <span className="inline-flex items-center gap-0.5 truncate">
                              <MapPin className="h-3 w-3" /> {hifzCodeName(j.code)}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="text-xs text-slate-400">No Hifz code</div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setModal({ type: 'code', item: j })}
                      title={j.code ? 'Change Hifz-us-Sehhat code' : 'Set Hifz-us-Sehhat code'}
                      aria-label={`Hifz code of ${j.name}`}
                    >
                      <Hash />
                    </button>
                    <button type="button" className="icon-btn" onClick={() => setModal({ type: 'jamaat', item: j })} title="Rename" aria-label={`Rename ${j.name}`}>
                      <Pencil />
                    </button>
                    <StatusToggle active={j.isActive} name={j.name} onClick={() => toggle('jamaat', j)} />
                  </li>
                ))}
                {shownJamaats.length === 0 && <li className="p-8 text-center text-sm text-slate-400">No Jamaats</li>}
              </ul>
            </>
          )}
        </div>
      </div>

      {modal?.type === 'code' && (
        <Modal title={`Hifz-us-Sehhat code: ${modal.item.name}`} onClose={() => setModal(null)}>
          <CodeForm jamaat={modal.item} takenBy={takenBy} onSubmit={saveCode} onCancel={() => setModal(null)} />
        </Modal>
      )}
      {modal && modal.type !== 'code' && (
        <Modal
          title={`${modal.item ? 'Rename' : 'Add'} ${modal.type === 'jamiat' ? 'Jamiat' : 'Jamaat'}`}
          onClose={() => setModal(null)}
        >
          <NameForm
            label={modal.type === 'jamiat' ? 'Jamiat' : 'Jamaat'}
            initial={modal.item?.name}
            onSubmit={saveName}
            onCancel={() => setModal(null)}
          />
        </Modal>
      )}
    </div>
  );
}
