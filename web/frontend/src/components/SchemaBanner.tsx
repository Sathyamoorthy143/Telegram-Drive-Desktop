import { useEffect, useState } from 'react';
import * as api from '../api';
import { Banner } from './org/ui';

interface TableCheck {
  table: string;
  exists: boolean;
  error?: string;
}

export function SchemaBanner() {
  const [missing, setMissing] = useState<string[] | null>(null);
  const [unconfigured, setUnconfigured] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getSchemaCheck()
      .then((res) => {
        if (cancelled) return;
        if (!res.supabase_configured) {
          setUnconfigured(true);
          return;
        }
        const miss = (res.tables || [])
          .filter((t: TableCheck) => !t.exists)
          .map((t: TableCheck) => t.table);
        if (miss.length > 0) setMissing(miss);
      })
      .catch(() => {
        // Older backends without the endpoint: stay silent.
      });
    return () => { cancelled = true; };
  }, []);

  if (unconfigured) {
    return (
      <div className="fixed top-2 left-1/2 -translate-x-1/2 z-[60] w-[min(92vw,640px)]">
        <Banner variant="warning">
          Supabase is not configured; session persistence and metadata are disabled.
        </Banner>
      </div>
    );
  }
  if (!missing || missing.length === 0) return null;
  return (
    <div className="fixed top-2 left-1/2 -translate-x-1/2 z-[60] w-[min(92vw,640px)]">
      <Banner variant="warning">
        Missing database tables: {missing.join(', ')}. Run the Supabase migrations to restore full functionality.
      </Banner>
    </div>
  );
}