import React from 'react';
import { formatINR } from '@shared/money';

export function MonthlyCollectionChart({
  data,
}: {
  data: Array<{ month: string; fixed_paise: number; bid_paise: number; total_paise: number }>;
}) {
  if (!data.length) {
    return (
      <div className="h-56 flex items-center justify-center text-xs text-[#758195]">
        No collection records yet.
      </div>
    );
  }

  const maxVal = Math.max(...data.map((d) => d.total_paise), 1);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end gap-4 text-[11px] text-[#758195]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#14243A]" /> Fixed Chit
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#3676B8]" /> Bid Chit
        </span>
      </div>
      <div className="h-48 flex items-end gap-3 pt-4 border-b border-[#E2E8F0] pb-2">
        {data.map((item) => {
          const fixedPct = Math.round((item.fixed_paise / maxVal) * 100);
          const bidPct = Math.round((item.bid_paise / maxVal) * 100);
          return (
            <div
              key={item.month}
              className="flex-1 flex flex-col items-center justify-end h-full group relative"
            >
              <div className="hidden group-hover:block absolute -top-2 bg-[#14243A] text-white text-[10px] px-2 py-1 rounded shadow-md whitespace-nowrap z-10">
                {item.month}: {formatINR(item.total_paise)}
              </div>
              <div className="w-full max-w-[42px] flex flex-col justify-end h-full gap-0.5">
                {item.bid_paise > 0 && (
                  <div
                    className="w-full bg-[#3676B8] rounded-t-xs transition-all duration-300"
                    style={{ height: `${Math.max(4, bidPct)}%` }}
                  />
                )}
                {item.fixed_paise > 0 && (
                  <div
                    className={`w-full bg-[#14243A] transition-all duration-300 ${
                      item.bid_paise === 0 ? 'rounded-t-xs' : ''
                    }`}
                    style={{ height: `${Math.max(4, fixedPct)}%` }}
                  />
                )}
              </div>
              <span className="text-[10px] text-[#758195] mt-2 font-medium">{item.month}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PaymentStatusChart({
  data,
}: {
  data: Array<{ status: string; count: number; total_paise: number }>;
}) {
  if (!data.length) {
    return (
      <div className="h-56 flex items-center justify-center text-xs text-[#758195]">
        No payment records yet.
      </div>
    );
  }

  const totalCount = data.reduce((s, d) => s + d.count, 0) || 1;
  const colors: Record<string, string> = {
    COMPLETED: '#16865C',
    PENDING_VERIFICATION: '#D99A28',
    FAILED: '#D94B4B',
    REVERSED: '#64748B',
  };

  return (
    <div className="space-y-3.5 py-2">
      {data.map((item) => {
        const pct = Math.round((item.count / totalCount) * 100);
        const color = colors[item.status] || '#3676B8';
        return (
          <div key={item.status} className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#182230]">{item.status.replace(/_/g, ' ')}</span>
              <span className="text-[#758195] tabular-nums">
                {item.count} ({pct}%) · {formatINR(item.total_paise)}
              </span>
            </div>
            <div className="h-2 bg-[#F1F5F9] rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{ width: `${pct}%`, backgroundColor: color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function MonthlyPayoutChart({
  data,
}: {
  data: Array<{ month: string; total_paise: number }>;
}) {
  if (!data.length) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-[#758195]">
        No disbursements recorded yet.
      </div>
    );
  }

  const maxVal = Math.max(...data.map((d) => d.total_paise), 1);
  return (
    <div className="h-44 flex items-end gap-3 pt-4 border-b border-[#E2E8F0] pb-2">
      {data.map((item) => {
        const pct = Math.round((item.total_paise / maxVal) * 100);
        return (
          <div
            key={item.month}
            className="flex-1 flex flex-col items-center justify-end h-full group relative"
          >
            <div className="hidden group-hover:block absolute -top-2 bg-[#14243A] text-white text-[10px] px-2 py-1 rounded shadow-md whitespace-nowrap z-10">
              {item.month}: {formatINR(item.total_paise)}
            </div>
            <div
              className="w-full max-w-[38px] bg-[#244A73] rounded-t-xs transition-all duration-300"
              style={{ height: `${Math.max(6, pct)}%` }}
            />
            <span className="text-[10px] text-[#758195] mt-2 font-medium">{item.month}</span>
          </div>
        );
      })}
    </div>
  );
}
