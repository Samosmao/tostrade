'use client';

import React, { useMemo, useState } from 'react';
import {
  History,
  Search,
  Download,
  Trash2,
  Eye,
  RefreshCw,
  ShieldAlert,
  ArrowUpDown,
} from 'lucide-react';
import { useMarketCandles } from '@/lib/hooks/useMarketData';
import { evaluateHistoricalSignalOutcome } from '@/lib/signals/generator';
import { useAppStore } from '@/lib/store/useAppStore';
import { HistoricalSignalRecord, TechnicalSignal } from '@/types/signal';

export function SignalHistoryView() {
  const {
    signalHistory,
    deleteSignalHistoryRecord,
    clearSignalHistory,
    updateSignalHistoryOutcomes,
    setLatestSignal,
    setShowSignalOverlay,
    setActiveTimeframe,
    setActiveSection,
    activeTimeframe,
    preferredProvider,
    allowDemoFallback,
  } = useAppStore();

  const { data: candleData } = useMarketCandles({
    timeframe: activeTimeframe,
    preferredProvider,
    allowDemoFallback,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'BUY' | 'SELL' | 'NO_TRADE'>(
    'ALL'
  );
  const [outcomeFilter, setOutcomeFilter] = useState<string>('ALL');
  const [sortDesc, setSortDesc] = useState(true);
  const [recomputing, setRecomputing] = useState(false);

  const filteredRecords = useMemo(() => {
    return signalHistory
      .filter((r) => {
        if (directionFilter !== 'ALL' && r.direction !== directionFilter) return false;
        if (outcomeFilter !== 'ALL' && r.outcomeStatus !== outcomeFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          return (
            r.strategyName.toLowerCase().includes(q) ||
            r.id.toLowerCase().includes(q) ||
            r.timeframe.toLowerCase().includes(q) ||
            r.providerName.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) =>
        sortDesc ? b.createdTimestamp - a.createdTimestamp : a.createdTimestamp - b.createdTimestamp
      );
  }, [signalHistory, directionFilter, outcomeFilter, searchQuery, sortDesc]);

  const handleEvaluateOutcomes = async () => {
    if (!candleData?.candles || signalHistory.length === 0) return;
    setRecomputing(true);
    try {
      const updated: HistoricalSignalRecord[] = signalHistory.map((rec) => {
        if (rec.timeframe !== activeTimeframe) return rec;
        const res = evaluateHistoricalSignalOutcome(rec, candleData.candles);
        return {
          ...rec,
          outcomeStatus: res.status,
          outcomeNotes: res.notes,
          outcomeEvaluatedAt: Date.now(),
        };
      });
      await updateSignalHistoryOutcomes(updated);
    } finally {
      setRecomputing(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Signal_ID',
      'Symbol',
      'Timeframe',
      'Strategy',
      'Provider',
      'Direction',
      'Entry',
      'Stop_Loss',
      'TP1',
      'TP2',
      'TP3',
      'Created_UTC',
      'Expiration_UTC',
      'Outcome_Status',
    ];
    const rows = filteredRecords.map((r) => [
      r.id,
      r.symbol,
      r.timeframe,
      `"${r.strategyName.replace(/"/g, '""')}"`,
      `"${r.providerName.replace(/"/g, '""')}"`,
      r.direction,
      r.entry ?? '',
      r.stopLoss ?? '',
      r.tp1 ?? '',
      r.tp2 ?? '',
      r.tp3 ?? '',
      new Date(r.createdTimestamp).toISOString(),
      new Date(r.expirationTimestamp).toISOString(),
      r.outcomeStatus,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tostrade-signal-history-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleViewRecordOnChart = async (rec: HistoricalSignalRecord) => {
    useAppStore.getState().setActiveSymbol(rec.symbol);
    const restored: TechnicalSignal = {
      id: rec.id,
      symbol: rec.symbol,
      direction: rec.direction,
      entry: rec.entry,
      stopLoss: rec.stopLoss,
      tp1: rec.tp1,
      tp2: rec.tp2,
      tp3: rec.tp3,
      riskRewardTp1: null,
      riskRewardTp2: rec.riskRewardTp2,
      riskRewardTp3: null,
      riskDollars:
        rec.entry && rec.stopLoss
          ? Math.round(Math.abs(rec.entry - rec.stopLoss) * 100) / 100
          : null,
      strategyId: rec.strategyId,
      strategyName: rec.strategyName,
      timeframe: rec.timeframe,
      confirmationTimeframe: rec.timeframe,
      confirmations: [],
      failedConditions: [],
      invalidationConditions: [],
      confidenceCategory: rec.confidenceCategory,
      confidenceHeuristicScore: 75,
      confidenceDisclaimer:
        'Historical proposed signal replay — Retained with original creation timestamp.',
      createdTimestamp: rec.createdTimestamp,
      dataTimestamp: rec.dataTimestamp,
      expirationTimestamp: rec.expirationTimestamp,
      provider: rec.provider,
      providerName: rec.providerName,
      isDemo: rec.isDemo,
      reasonSummary: rec.reasonSummary,
      source: rec.source,
    };

    setActiveTimeframe(rec.timeframe);
    await setLatestSignal(restored, false);
    setShowSignalOverlay(true);
    setActiveSection('chart');
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="gv-workflow-head p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="gv-workflow-title text-navy-900 dark:text-white flex items-center gap-2">
              <History className="h-5 w-5 text-amber-500" />
              <span>Local Proposed Signal History (IndexedDB)</span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 text-amber-600 shrink-0" />
              <span>
                Analytical proposals only — Never labeled as executed broker trades. Same-candle TP+SL touches are marked AMBIGUOUS.
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap text-xs">
            <button
              type="button"
              onClick={() => void handleEvaluateOutcomes()}
              disabled={recomputing || signalHistory.length === 0}
              className="px-3 py-1.5 rounded-lg bg-navy-900 text-amber-400 font-semibold flex items-center gap-1.5 disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${recomputing ? 'animate-spin' : ''}`} />
              <span>Verify OHLC Outcomes</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredRecords.length === 0}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1.5 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              onClick={() => void clearSignalHistory()}
              disabled={signalHistory.length === 0}
              className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 font-semibold flex items-center gap-1.5 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete All History</span>
            </button>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search strategy, ID, timeframe..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
          </div>

          <select
            value={directionFilter}
            onChange={(e) =>
              setDirectionFilter(e.target.value as 'ALL' | 'BUY' | 'SELL' | 'NO_TRADE')
            }
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          >
            <option value="ALL">All Directions</option>
            <option value="BUY">BUY Only</option>
            <option value="SELL">SELL Only</option>
            <option value="NO_TRADE">NO TRADE Logs</option>
          </select>

          <select
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          >
            <option value="ALL">All Outcome Statuses</option>
            <option value="PENDING">PENDING</option>
            <option value="TP1_REACHED">TP1 REACHED</option>
            <option value="TP2_REACHED">TP2 REACHED</option>
            <option value="TP3_REACHED">TP3 REACHED</option>
            <option value="STOP_LOSS_HIT">STOP LOSS HIT</option>
            <option value="AMBIGUOUS_SAME_CANDLE">AMBIGUOUS (Same Candle)</option>
            <option value="EXPIRED">EXPIRED</option>
          </select>

          <button
            type="button"
            onClick={() => setSortDesc(!sortDesc)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-center gap-1.5 font-semibold"
          >
            <ArrowUpDown className="h-3.5 w-3.5" />
            <span>Sort: {sortDesc ? 'Newest First' : 'Oldest First'}</span>
          </button>
        </div>
      </div>

      {/* History Table */}
      <div className="gv-panel shadow-xs overflow-hidden">
        <div className="gv-tabular overflow-x-auto" tabIndex={0} role="region" aria-label="Financial data table">
          <table className="gv-ledger-table w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <th className="py-2.5 px-3">Created (UTC)</th>
                <th className="py-2.5 px-3">TF</th>
                <th className="py-2.5 px-3">Strategy</th>
                <th className="py-2.5 px-3">Direction</th>
                <th className="py-2.5 px-3">Entry</th>
                <th className="py-2.5 px-3">Stop Loss</th>
                <th className="py-2.5 px-3">TP1 / TP2 / TP3</th>
                <th className="py-2.5 px-3">Provider</th>
                <th className="py-2.5 px-3">OHLC Outcome Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">
                    No signal history records match your current filters.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => (
                  <tr
                    key={rec.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 font-mono"
                  >
                    <td className="py-2.5 px-3 text-[11px] text-slate-500">
                      {new Date(rec.createdTimestamp).toISOString().replace('T', ' ').slice(0, 19)}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-navy-900 dark:text-amber-400">
                      {rec.timeframe}
                    </td>
                    <td className="py-2.5 px-3 font-sans font-medium text-slate-800 dark:text-slate-200">
                      {rec.strategyName}
                    </td>
                    <td className="py-2.5 px-3 font-sans">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          rec.direction === 'BUY'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : rec.direction === 'SELL'
                              ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {rec.direction}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-bold">
                      {rec.entry ? `$${rec.entry.toFixed(2)}` : '--'}
                    </td>
                    <td className="py-2.5 px-3 text-red-600">
                      {rec.stopLoss ? `$${rec.stopLoss.toFixed(2)}` : '--'}
                    </td>
                    <td className="py-2.5 px-3 text-emerald-600 text-[11px]">
                      {rec.tp1 ? `$${rec.tp1.toFixed(2)}` : '--'} /{' '}
                      {rec.tp2 ? `$${rec.tp2.toFixed(2)}` : '--'} /{' '}
                      {rec.tp3 ? `$${rec.tp3.toFixed(2)}` : '--'}
                    </td>
                    <td className="py-2.5 px-3 font-sans text-[11px] text-slate-500">
                      {rec.providerName}
                    </td>
                    <td className="py-2.5 px-3 font-sans">
                      <span
                        title={rec.outcomeNotes}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          rec.outcomeStatus.startsWith('TP')
                            ? 'bg-emerald-100 text-emerald-800'
                            : rec.outcomeStatus === 'STOP_LOSS_HIT'
                              ? 'bg-red-100 text-red-800'
                              : rec.outcomeStatus === 'AMBIGUOUS_SAME_CANDLE'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {rec.outcomeStatus.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-sans">
                      <div className="flex items-center justify-end gap-1.5">
                        {rec.direction !== 'NO_TRADE' && (
                          <button
                            type="button"
                            onClick={() => void handleViewRecordOnChart(rec)}
                            className="p-1.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 hover:bg-amber-100"
                            title="View Setup on Chart"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteSignalHistoryRecord(rec.id)}
                          className="p-1.5 rounded text-slate-400 hover:text-red-600"
                          title="Delete Record"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
