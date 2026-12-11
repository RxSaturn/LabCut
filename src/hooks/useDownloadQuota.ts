import { useEffect, useState } from 'react';
import { quotaManager, type QuotaSnapshot } from '../services/quotaManager';

/**
 * React hook subscribing to live daily download quota updates across tabs and mirrored storage.
 */
export function useDownloadQuota(): QuotaSnapshot {
  const [snapshot, setSnapshot] = useState<QuotaSnapshot>(() => quotaManager.getSnapshot());

  useEffect(() => {
    let active = true;
    const unsubscribe = quotaManager.subscribe((next) => {
      if (active) setSnapshot(next);
    });
    void quotaManager.syncFromStorage().then((synced) => {
      if (active) setSnapshot(synced);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return snapshot;
}
