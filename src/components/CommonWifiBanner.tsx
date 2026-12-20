import { useState } from 'react';
import { Check, Copy, Wifi } from 'lucide-react';

interface CommonWifiBannerProps {
  wifiId: string;
  wifiPw: string;
  onCopyCommonWifi: () => void;
}

export function CommonWifiBanner({
  wifiId,
  wifiPw,
  onCopyCommonWifi,
}: CommonWifiBannerProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    onCopyCommonWifi();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
          <Wifi className="h-3.5 w-3.5 text-blue-700" />
          전 기기 공통 무선 인터넷
        </span>
        <span aria-hidden="true" className="text-slate-300">·</span>
        <span className="font-mono text-slate-700">
          ID: <strong className="font-semibold text-slate-900">{wifiId || '(미설정)'}</strong>
        </span>
        <span aria-hidden="true" className="text-slate-300">/</span>
        <span className="font-mono text-slate-700">
          PW: <strong className="font-semibold text-slate-900">{wifiPw || '(미설정)'}</strong>
        </span>
      </div>

      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
      >
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5 text-emerald-600" />
            공통 Wi-Fi 복사됨
          </>
        ) : (
          <>
            <Copy className="h-3.5 w-3.5" />
            공통 ID/PW 복사
          </>
        )}
      </button>
    </div>
  );
}
