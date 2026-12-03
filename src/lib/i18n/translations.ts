export type SupportedLanguage = 'en' | 'km';

export const UI_TRANSLATIONS: Record<
  SupportedLanguage,
  {
    nav: {
      overview: string;
      chart: string;
      signals: string;
      strategyBuilder: string;
      aiAnalysis: string;
      marketInsights: string;
      signalHistory: string;
      settings: string;
    };
    topBar: {
      marketOpen: string;
      marketClosed: string;
      provider: string;
      updated: string;
      refresh: string;
      refreshing: string;
      indicativeDisclaimer: string;
      logout: string;
    };
    overview: {
      xauusdPrice: string;
      dailyChange: string;
      currentTrend: string;
      volatility: string;
      latestSignal: string;
      latestAiAssessment: string;
      dataProvider: string;
      dataFreshness: string;
    };
    signals: {
      evaluateSignal: string;
      analyzeWithAi: string;
      entryPrice: string;
      stopLoss: string;
      takeProfit1: string;
      takeProfit2: string;
      takeProfit3: string;
      riskReward: string;
      confirmations: string;
      failedConditions: string;
      invalidation: string;
      heuristicDisclaimer: string;
      noAutoTradeWarning: string;
    };
  }
> = {
  en: {
    nav: {
      overview: 'Overview',
      chart: 'Chart Workspace',
      signals: 'Technical Signals',
      strategyBuilder: 'Strategy Builder',
      aiAnalysis: 'AI Analysis',
      marketInsights: 'Market Insights',
      signalHistory: 'Signal History',
      settings: 'Settings',
    },
    topBar: {
      marketOpen: 'MARKET OPEN',
      marketClosed: 'MARKET CLOSED',
      provider: 'Provider',
      updated: 'Updated',
      refresh: 'Refresh',
      refreshing: 'Syncing...',
      indicativeDisclaimer: 'Indicative analytical feed — Not guaranteed executable broker pricing',
      logout: 'Sign Out',
    },
    overview: {
      xauusdPrice: 'XAU/USD Spot Price',
      dailyChange: '24h Session Change',
      currentTrend: 'Primary Market Trend',
      volatility: 'Volatility Regime (ATR)',
      latestSignal: 'Latest Technical Signal',
      latestAiAssessment: 'Latest Groq AI Assessment',
      dataProvider: 'Active Data Feed',
      dataFreshness: 'Feed Freshness',
    },
    signals: {
      evaluateSignal: 'Run Deterministic Signal Check',
      analyzeWithAi: 'Analyze XAUUSD with AI',
      entryPrice: 'Entry Reference',
      stopLoss: 'Stop Loss (SL)',
      takeProfit1: 'Target 1 (TP1)',
      takeProfit2: 'Target 2 (TP2)',
      takeProfit3: 'Target 3 (TP3)',
      riskReward: 'Risk / Reward',
      confirmations: 'Passed Technical Confirmations',
      failedConditions: 'Unmet Strategy Conditions',
      invalidation: 'Setup Invalidation Conditions',
      heuristicDisclaimer:
        'Confidence is a deterministic rule-confluence rating, not a statistically guaranteed win probability.',
      noAutoTradeWarning:
        'Analytical Proposal Only — Tos Trade Version 1 does not execute trades automatically.',
    },
  },
  km: {
    nav: {
      overview: 'ទិដ្ឋភាពទូទៅ (Overview)',
      chart: 'ក្រាហ្វវិភាគ (Chart)',
      signals: 'សញ្ញាបច្ចេកទេស (Signals)',
      strategyBuilder: 'បង្កើតយុទ្ធសាស្ត្រ (Strategy)',
      aiAnalysis: 'ការវិភាគដោយ AI (Groq AI)',
      marketInsights: 'ទិន្នន័យស៊ីជម្រៅ (Insights)',
      signalHistory: 'ប្រវត្តិសញ្ញា (History)',
      settings: 'ការកំណត់ (Settings)',
    },
    topBar: {
      marketOpen: 'ទីផ្សារបើកដំណើរការ',
      marketClosed: 'ទីផ្សារបិទ',
      provider: 'ប្រភពទិន្នន័យ',
      updated: 'ធ្វើបច្ចុប្បន្នភាព',
      refresh: 'ផ្ទុកឡើងវិញ',
      refreshing: 'កំពុងទាញទិន្នន័យ...',
      indicativeDisclaimer: 'ទិន្នន័យសម្រាប់វិភាគប៉ុណ្ណោះ — មិនមែនជាតម្លៃជួញដូរផ្ទាល់របស់ឈ្មួញកណ្តាលទេ',
      logout: 'ចាកចេញ',
    },
    overview: {
      xauusdPrice: 'តម្លៃមាស XAU/USD',
      dailyChange: 'បម្រែបម្រួលប្រចាំថ្ងៃ',
      currentTrend: 'និន្នាការទីផ្សារបច្ចុប្បន្ន',
      volatility: 'កម្រិតผันผวน (ATR)',
      latestSignal: 'សញ្ញាបច្ចេកទេសចុងក្រោយ',
      latestAiAssessment: 'ការវាយតម្លៃចុងក្រោយពី AI',
      dataProvider: 'ប្រភពទិន្នន័យសកម្ម',
      dataFreshness: 'ភាពថ្មីនៃទិន្នន័យ',
    },
    signals: {
      evaluateSignal: 'គណនាសញ្ញាបច្ចេកទេស',
      analyzeWithAi: 'វិភាគ XAUUSD ជាមួយ AI (Analyze XAUUSD with AI)',
      entryPrice: 'តម្លៃចូល (Entry)',
      stopLoss: 'កាត់ខាត (Stop Loss)',
      takeProfit1: 'គោលដៅទី ១ (TP1)',
      takeProfit2: 'គោលដៅទី ២ (TP2)',
      takeProfit3: 'គោលដៅទី ៣ (TP3)',
      riskReward: 'ផលធៀបហានិភ័យ/ផលចំណេញ',
      confirmations: 'លក្ខខណ្ឌបច្ចេកទេសដែលបានបំពេញ',
      failedConditions: 'លក្ខខណ្ឌដែលមិនទាន់បំពេញ',
      invalidation: 'លក្ខខណ្ឌមោឃភាពនៃសញ្ញា',
      heuristicDisclaimer:
        'កម្រិតទំនុកចិត្តគឺជាការវាយតម្លៃតាមលក្ខខណ្ឌបច្ចេកទេស មិនមែនជាការធានាភាគរយឈ្នះនោះទេ។',
      noAutoTradeWarning:
        'សម្រាប់ជាជំនួយក្នុងការវិភាគប៉ុណ្ណោះ — ប្រព័ន្ធមិនធ្វើការជួញដូរស្វ័យប្រវត្តិទេ។',
    },
  },
};
