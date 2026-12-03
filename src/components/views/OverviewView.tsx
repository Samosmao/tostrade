'use client';

import { useState } from 'react';
import { ArrowUpRight, CandlestickChart, Play } from 'lucide-react';
import { useMarketCandles } from '@/lib/hooks/useMarketData';
import { useAppStore } from '@/lib/store/useAppStore';
import type { TechnicalSignal } from '@/types/signal';
import { XauusdChartPane } from '../chart/XauusdChartPane';
import { CommandCenterRibbon, ExecutionSideDock } from '../terminal/CommandCenterPanel';
import { TechnicalContext } from './TechnicalContext';

export function OverviewView() {
  const { activeTimeframe, setActiveTimeframe, chartType, preferredProvider, allowDemoFallback, getActiveStrategy,
    latestSignal, setLatestSignal, signalHistory, setActiveSection } = useAppStore();
  const strategy = getActiveStrategy();
  const { data } = useMarketCandles({ timeframe: activeTimeframe, preferredProvider, allowDemoFallback });
  const [evaluating, setEvaluating] = useState(false);
  const [evaluationError, setEvaluationError] = useState('');
  const [context, setContext] = useState(true);
  const quote = data?.quote;
  const number = (value?: number | null) => value == null ? '—' : value.toFixed(data?.digits ?? 5);

  async function evaluate() {
    setEvaluating(true);
    setEvaluationError('');
    try {
      const response = await fetch('/api/signals/evaluate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: useAppStore.getState().activeSymbol,
          timeframe: activeTimeframe, strategyId: strategy.id,
          customStrategy: strategy.isBuiltIn ? undefined : strategy, preferredProvider, allowDemoFallback,
        }),
      });
      if (!response.ok) throw new Error();
      const { signal } = await response.json() as { signal: TechnicalSignal };
      await setLatestSignal(signal, true);
    } catch {
      setEvaluationError('Strategy evaluation is unavailable. Try again after the feed reconnects.');
    } finally { setEvaluating(false); }
  }

  return <section className="gv-workbench" aria-label="Trading overview">
    <header className="gv-desk-title">
      <div><p>MARKETS / METALS</p><h1>Forex analysis desk</h1><span>{useAppStore.getState().activeSymbol} · Twelve Data provider quotes</span></div>
      <div className="gv-desk-actions">
        <button type="button" onClick={() => setContext(!context)} aria-pressed={context}>Context</button>
        <button type="button" onClick={() => setActiveSection('chart')}><CandlestickChart size={15} /> Workspace</button>
        <button type="button" className="gv-desk-primary" disabled={evaluating} onClick={() => void evaluate()}><Play size={14} /> {evaluating ? 'Evaluating…' : 'Evaluate strategy'}</button>
      </div>
    </header>
    {evaluationError && <p role="alert" className="gv-desk-alert">{evaluationError}</p>}
    <div className="gv-market-strip" aria-label="Market snapshot">
      <div><span>LAST PRICE</span><strong>{quote ? quote.price.toFixed(data?.digits ?? 5) : '—'}</strong></div>
      <div><span>SESSION CHANGE</span><strong className={(quote?.changePercent ?? 0) < 0 ? 'gv-negative' : 'gv-positive'}>{quote ? (quote.changePercent > 0 ? '+' : '') + number(quote.changePercent) + '%' : '—'}</strong></div>
      <div><span>DAY HIGH</span><strong>{number(quote?.high)}</strong></div>
      <div><span>DAY LOW</span><strong>{number(quote?.low)}</strong></div>
      <div><span>SESSION</span><strong>{data?.marketStatus.sessionName ?? '—'}</strong></div>
    </div>
    <div className={context ? 'gv-desk-grid' : 'gv-desk-grid gv-no-context'}>
      <CommandCenterRibbon />
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_310px] items-start">
        <div className="min-w-0"><XauusdChartPane paneId="overview" timeframe={activeTimeframe} chartType={chartType} height={430} onTimeframeChange={setActiveTimeframe} /></div>
        <ExecutionSideDock />
      </div>
      {context && <TechnicalContext data={data} signal={latestSignal} strategy={strategy.name} />}
    </div>
    <div className="gv-desk-log">
      <div><h2>Signal activity</h2><button type="button" onClick={() => setActiveSection('history')}>History <ArrowUpRight size={13} /></button></div>
      {signalHistory.length === 0 ? <p>No saved signals in this browser.</p> :
        <div role="region" aria-label="Recent signals" tabIndex={0} className="overflow-x-auto">
          <table><thead><tr><th>Setup</th><th>Direction</th><th>Frame</th><th>Entry</th><th>Outcome</th></tr></thead>
          <tbody>{signalHistory.slice(0, 5).map(record => <tr key={record.id}><td>{record.strategyName}</td><td>{record.direction}</td><td>{record.timeframe}</td><td>{number(record.entry)}</td><td>{record.outcomeStatus.replaceAll('_',' ')}</td></tr>)}</tbody></table>
        </div>}
    </div>
  </section>;
}
