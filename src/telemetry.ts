type Usage = { used?: number; total?: number; percent?: number };

type HostStats = {
  hostname?: string;
  arch?: string;
  os?: string;
  cpu_count?: number;
  cpu_percent?: number;
  load_avg?: number[];
  memory?: Usage;
  disk?: Usage;
  uptime_seconds?: number;
  hermes_version?: string;
  python_version?: string;
};

export function percent(value?: number | null) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(100, Math.max(0, value)) : null;
}

function capacity(label: string, usage?: Usage) {
  const pct = percent(usage?.percent);
  const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);
  return {
    label,
    value: usage && Number.isFinite(usage.used) && Number.isFinite(usage.total)
      ? `${gb(usage.used!)} / ${gb(usage.total!)} GB` : '—',
    detail: pct === null ? '' : `${pct.toFixed(1)}% used`,
    pct,
  };
}

// Hermes can report the host identity without psutil or individual probes.
export function hostSummary(stats: HostStats | null) {
  if (!stats) return null;
  const arch = stats.arch === 'aarch64' ? 'ARM64' : stats.arch;
  const identity = [
    stats.hostname,
    [stats.os, arch].filter(Boolean).join(' '),
    stats.cpu_count && `${stats.cpu_count} vCPUs`,
  ].filter(Boolean).join(' · ');
  const cpu = percent(stats.cpu_percent);
  const loads = Array.isArray(stats.load_avg) ? stats.load_avg.filter(Number.isFinite) : [];
  const uptime = stats.uptime_seconds;
  const hasUptime = uptime != null && Number.isFinite(uptime) && uptime >= 0;
  const runtime = [
    stats.hermes_version && `Hermes v${stats.hermes_version}`,
    stats.python_version && `Py ${stats.python_version}`,
  ].filter(Boolean).join(' · ');
  if (!identity && !runtime && cpu === null && !loads.length && !stats.memory && !stats.disk && !hasUptime) return null;
  const hours = hasUptime ? Math.floor(uptime / 3600) : 0;
  return {
    identity,
    tiles: [
      {
        label: 'CPU load',
        value: cpu === null ? '—' : `${cpu.toFixed(1)}%`,
        detail: loads.length ? `Load average · ${loads.map(n => n.toFixed(2)).join(', ')}` : '',
        pct: null,
      },
      capacity('Memory', stats.memory),
      capacity('Disk', stats.disk),
      {
        label: 'Uptime',
        value: hasUptime ? `${hours ? hours + 'h ' : ''}${Math.floor(uptime % 3600 / 60)}m` : '—',
        detail: runtime,
        pct: null,
      },
    ],
  };
}
