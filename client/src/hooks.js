import { useEffect, useState } from 'react';
import { api, qs } from './api';
import { useLive } from './live';

/** Jamiats visible to the current user. */
export function useJamiats({ activeOnly = false } = {}) {
  const [jamiats, setJamiats] = useState([]);
  const [version, setVersion] = useState(0);
  useLive(['masters', 'me'], () => setVersion((v) => v + 1));
  useEffect(() => {
    api.get(`/masters/jamiats${qs({ active: activeOnly ? 'true' : '' })}`).then((d) => setJamiats(d.jamiats)).catch(() => {});
  }, [activeOnly, version]);
  return jamiats;
}

/** Jamaats of one Jamiat (empty when no Jamiat selected). */
export function useJamaats(jamiatId, { activeOnly = false } = {}) {
  const [jamaats, setJamaats] = useState([]);
  const [version, setVersion] = useState(0);
  useLive(['masters'], () => setVersion((v) => v + 1));
  useEffect(() => {
    if (!jamiatId) return setJamaats([]);
    let cancelled = false;
    api
      .get(`/masters/jamaats${qs({ jamiat: jamiatId, active: activeOnly ? 'true' : '' })}`)
      .then((d) => !cancelled && setJamaats(d.jamaats))
      .catch(() => !cancelled && setJamaats([]));
    return () => {
      cancelled = true;
    };
  }, [jamiatId, activeOnly, version]);
  return jamaats;
}

/** Activities for a tab ('report' | 'followup'). */
export function useActivities(type, { activeOnly = false } = {}) {
  const [activities, setActivities] = useState([]);
  const [version, setVersion] = useState(0);
  useLive(['activities'], () => setVersion((v) => v + 1));
  useEffect(() => {
    api
      .get(`/activities${qs({ type, active: activeOnly ? 'true' : '' })}`)
      .then((d) => setActivities(d.activities))
      .catch(() => {});
  }, [type, activeOnly, version]);
  return activities;
}

/**
 * Hifz Us Sehhat access of the current user: { hasAccess, jamiats: [{ _id, name, jamaats: [...] }] }.
 * Super Admin: always has access (jamiats = the whole list). JC: only Jamaats on the list in their Jamiats.
 */
export function useHifzAccess() {
  const [access, setAccess] = useState({ loaded: false, hasAccess: false, jamiats: [] });
  const [version, setVersion] = useState(0);
  useLive(['hifz', 'masters', 'me'], () => setVersion((v) => v + 1));
  useEffect(() => {
    let cancelled = false;
    api
      .get('/hifz/access')
      .then((d) => !cancelled && setAccess({ loaded: true, ...d }))
      .catch(() => !cancelled && setAccess({ loaded: true, hasAccess: false, jamiats: [] }));
    return () => {
      cancelled = true;
    };
  }, [version]);
  return access;
}

/**
 * What the JC portal shows (Super Admin > Settings): { loaded, showReport, showFollowUp }.
 * Until loaded, everything counts as shown (no flicker for the common case).
 */
export function usePortal() {
  const [portal, setPortal] = useState({ loaded: false, showReport: true, showFollowUp: true });
  const [version, setVersion] = useState(0);
  useLive(['settings'], () => setVersion((v) => v + 1));
  useEffect(() => {
    let cancelled = false;
    api
      .get('/settings/portal')
      .then((d) => !cancelled && setPortal({ loaded: true, ...d.portal }))
      .catch(() => !cancelled && setPortal((p) => ({ ...p, loaded: true })));
    return () => {
      cancelled = true;
    };
  }, [version]);
  return portal;
}
