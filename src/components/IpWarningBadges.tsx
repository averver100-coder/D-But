import { AlertTriangle } from 'lucide-react';
import { IpAnomaly } from '../types';

interface IpWarningBadgesProps {
  anomalies?: IpAnomaly[];
}

export function IpWarningBadges({ anomalies }: IpWarningBadgesProps) {
  if (!anomalies || anomalies.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {anomalies.map((item) => (
        <span
          key={item.type}
          title={item.detail}
          className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 whitespace-nowrap"
        >
          <AlertTriangle className="h-3 w-3 shrink-0" />
          {item.label}
        </span>
      ))}
    </div>
  );
}
