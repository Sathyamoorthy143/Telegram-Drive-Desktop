import { useEffect, useState } from 'react';

export interface SchemaApi {
  getSchemaCheck: () => Promise<{ supabase_configured: boolean; tables: { table: string; exists: boolean; error?: string }[]; healthy: boolean }>;
}

interface TableCheck {
  table: string;
  exists: boolean;
  error?: string;
}

export function SchemaBanner({ api }: { api: SchemaApi }) {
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
      .catch(() => {});
    return () => { cancelled = true; };
  }, [api]);

  if (unconfigured) {
    return (
      <div className="px-4 py-2 bg-yellow-500/10 border-b border-yellow-500/30 text-xs text-yellow-300">
        Supabase is not configured; some features are disabled.
      </div>
    );
  }
  if (missing && missing.length > 0) {
    return (
      <div className="px-4 py-2 bg-red-500/10 border-b border-red-500/30 text-xs text-red-300">
        Missing tables: {missing.join(', ')}. Run the migrations.
      </div>
    );
  }
  return null;
}