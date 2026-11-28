import { useState, useEffect, useMemo, useRef } from 'react';
import { getTodayDateString, getDailyStudyPlan } from '../services/srsEngine.js';
import { getDailyNewLimit, loadStudyPreferences } from '../services/studyPreferences.js';
import { getCurrentUser } from '../services/auth.js';

export function useDailyQuotaPlan({ currentUser, sets, simulatedDate, enrolledLibrarySets = [] }) {
  // Account-scoped daily new-card limit: cached per owner, refreshed from the API on account change.
  // State is owner-tagged so the first render for a new account reads that account's cache
  // synchronously, before passive effects run (never inherits the previous account's limit).
  const dailyOwner = String(currentUser?.id ?? 'guest');
  const [dailyPreference, setDailyPreference] = useState(() => ({
    owner: dailyOwner,
    dailyNewLimit: getDailyNewLimit(dailyOwner),
  }));
  const dailyOwnerRef = useRef(dailyOwner);
  dailyOwnerRef.current = dailyOwner;
  const dailyNewLimit = dailyPreference.owner === dailyOwner
    ? dailyPreference.dailyNewLimit
    : getDailyNewLimit(dailyOwner);

  // Today (VN) must roll over while the app stays open; simulated date still wins for tests.
  const [actualToday, setActualToday] = useState(() => getTodayDateString());
  useEffect(() => {
    let timer;
    const scheduleNextMinute = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setActualToday(getTodayDateString());
        scheduleNextMinute();
      }, 60000 - (Date.now() % 60000) + 50);
    };
    const refresh = () => {
      setActualToday(getTodayDateString());
      scheduleNextMinute();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    scheduleNextMinute();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);
  const todayStr = simulatedDate || actualToday;

  // Declared before activeSet: the global virtual deck reads the same account-wide plan.
  const dailyPlan = useMemo(
    () => getDailyStudyPlan(sets, todayStr, dailyNewLimit, { enrolledLibrarySets }),
    [sets, todayStr, dailyNewLimit, enrolledLibrarySets]
  );

  useEffect(() => {
    dailyOwnerRef.current = dailyOwner;
    setDailyPreference({ owner: dailyOwner, dailyNewLimit: getDailyNewLimit(dailyOwner) });
    let cancelled = false;
    loadStudyPreferences(dailyOwner)
      .then((prefs) => {
        if (!cancelled && dailyOwnerRef.current === dailyOwner) {
          setDailyPreference({ owner: dailyOwner, dailyNewLimit: prefs.dailyNewLimit });
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [dailyOwner]);

  useEffect(() => {
    const applyPreference = (userId, value) => {
      if (String(userId) !== dailyOwnerRef.current) return;
      if (String(getCurrentUser()?.id ?? 'guest') !== dailyOwnerRef.current) return;
      if (!Number.isInteger(value) || value < 0 || value > 200) return;
      setDailyPreference({ owner: dailyOwnerRef.current, dailyNewLimit: value });
    };
    const onPreferences = (event) => applyPreference(event.detail?.userId, event.detail?.dailyNewLimit);
    const onStorage = (event) => {
      const prefix = 'quizfast_daily_new_limit__';
      if (typeof event.key !== 'string' || !event.key.startsWith(prefix)) return;
      const owner = event.key.slice(prefix.length);
      if (owner !== dailyOwnerRef.current) return;
      applyPreference(owner, event.newValue === null ? getDailyNewLimit(owner) : Number(event.newValue));
    };
    window.addEventListener('study:preferences', onPreferences);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('study:preferences', onPreferences);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return {
    dailyOwner,
    dailyNewLimit,
    todayStr,
    dailyPlan,
  };
}
