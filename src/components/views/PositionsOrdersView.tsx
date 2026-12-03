'use client';

import React, { useEffect, useState } from 'react';
import { Layers, RefreshCw } from 'lucide-react';

export function PositionsOrdersView() {
  const [positions, setPositions] = useState<Array<Record<string, unknown>>>([]);
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);

  async function load() {
    const [p, o] = await Promise.all([fetch('/api/positions'), fetch('/api/orders')]);
    if (p.ok) setPositions(((await p.json()).positions ?? []) as Array<Record<string, unknown>>);
    if (o.ok) setOrders(((await o.json()).orders ?? []) as Array<Record<string, unknown>>);
  }

  useEffect(() => { void load(); }, []);

  return (
    <div className="space-y-4 p-4 text-slate-100">
      <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center gap-2.5">
          <Layers className="h-5 w-5 text-amber-400" />
          <div>
            <h1 className="text-base font-semibold text-white">MT5 Demo Positions & Order Queue</h1>
            <p className="text-xs text-slate-400">Broker-fill synchronized XAUUSD positions and idempotent orders</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs hover:bg-slate-700"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-2 text-sm font-semibold text-white">Positions ({positions.length})</h2>
        {positions.length === 0 ? (
          <p className="text-xs text-slate-400">No MT5 Demo positions synced yet.</p>
        ) : (
          <div className="space-y-1 text-xs">
            {positions.map((p) => (
              <div key={String(p.id)} className="flex justify-between rounded bg-slate-950/60 p-2">
                <span>#{String(p.mt5Ticket)} Â· {String(p.side)} {String(p.lots)} XAUUSD @ {String(p.openPrice)}</span>
                <span className="text-amber-300">{String(p.status)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-2 text-sm font-semibold text-white">Orders ({orders.length})</h2>
        {orders.length === 0 ? (
          <p className="text-xs text-slate-400">No orders submitted yet.</p>
        ) : (
          <div className="space-y-1 text-xs">
            {orders.map((o) => (
              <div key={String(o.id)} className="flex justify-between rounded bg-slate-950/60 p-2">
                <span>{String(o.side)} {String(o.requestedLots)} XAUUSD</span>
                <span className="text-slate-300">{String(o.approvalStatus)} Â· {String(o.executionStatus)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
