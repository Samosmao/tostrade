# GoldVision AI — XAU/USD Trading Intelligence Platform (V1.0 Production)

GoldVision AI is a full-stack institutional-style XAU/USD (Gold/USD) quantitative analysis platform built with **Next.js App Router, React, TypeScript (Strict Mode), Tailwind CSS, TradingView Lightweight Charts, Zustand, TanStack Query, IndexedDB, and Zod**.

## Core Capabilities

1. **Interactive XAU/USD Chart Workspace**:
   - Candlestick, OHLC Bars, Line, and Area series.
   - 8 supported timeframes: `M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1`, `W1`.
   - Multi-chart layouts: `1 Chart`, `2 Charts` (Split), and `4 Charts` (2x2 Grid, e.g., M5/M15/H1/H4) with optional synchronized crosshair.
   - Auto-fit, fullscreen, PNG screenshot export, and confirmed-candle locking.

2. **Full Mathematical Indicator & Market Structure Engine (24 Indicators)**:
   - **Trend**: EMA (9 / 21 / 50 / 100 / 200), SMA (20), Supertrend (10, 3), Ichimoku Cloud (9, 26, 52).
   - **Momentum**: RSI (14), MACD (12, 26, 9), Stochastic (14, 3, 3), Stochastic RSI, ADX (14).
   - **Volatility**: ATR (14), Bollinger Bands (20, 2).
   - **Market Structure**: Dynamic Support/Resistance Clustering, Swing High/Low Pivots, Structure Labels (`HH`, `HL`, `LH`, `LL`), Break of Structure (`BOS`), Change of Character (`CHoCH`), Fair Value Gaps (`FVG`), and Institutional Order Blocks (`OB`).
   - **Additional**: Classic Floor Pivot Points, Previous Day High/Low (`PDH`/`PDL`), and volume-conditional `VWAP`.
   - Chart indicator visibility is strictly decoupled from strategy-required indicator calculations.

3. **Flexible Strategy Builder (8 Built-in Presets + Custom Strategy CRUD)**:
   - Built-in deterministic strategies: *EMA Trend Following*, *RSI + MACD Momentum*, *M5 Scalping*, *Breakout and Retest*, *Support and Resistance Reversal*, *Smart Money Concepts*, *Bollinger Bands Mean Reversion*, *Multi-Timeframe Confluence*, and *Custom Quantitative Strategy*.
   - Full rule builder, JSON Import/Export, and IndexedDB persistence.

4. **Deterministic Technical Signal Engine & Chart Overlays**:
   - Evaluates `BUY`, `SELL`, or `NO TRADE` with strict Entry, Stop Loss, TP1, TP2, and TP3 geometry validation (`SL < Entry < TP1 < TP2 < TP3` for BUY; `SL > Entry > TP1 > TP2 > TP3` for SELL).
   - Plots interactive Entry/SL/TP1/TP2/TP3 price lines on the chart.

5. **TradingView-Style Drawing Tools & Layout Persistence (13 Tools)**:
   - Crosshair, Trendline, Horizontal Line, Vertical Line, Ray, Rectangle, Support/Resistance Zone, Fibonacci Retracement, Text Annotation, Arrow, Price Range, Long Position, and Short Position.
   - Supports create, select, drag-to-move, anchor-handle resize, style/color customization, lock, hide, delete, undo/redo (`Ctrl+Z` / `Ctrl+Y`), and automatic IndexedDB persistence.

6. **Smart Multi-API Market Data Provider & Failover Manager**:
   - Primary: Twelve Data (`https://api.twelvedata.com`, symbol `XAU/USD`).
   - Automatic circuit-breaker failover on HTTP 429 rate limits, timeouts, or stale feeds to Secondary/Tertiary configured providers or a clearly badged Deterministic Simulation Feed (`DEMO`).
   - Never mixes candles from different providers; reloads a coherent dataset on failover.

7. **Groq AI Manual Analysis Assistant (English & Khmer)**:
   - Triggered exclusively via the manual **"Analyze XAUUSD with AI"** button.
   - Server-side `GROQ_API_KEY` protection, structured JSON validation, Entry/SL/TP cross-checking, and bilingual output in English (`en`) and Khmer (`km` — ភាសាខ្មែរ).

8. **Safety & Security**:
   - Single-owner HMAC-SHA256 session authentication (`/api/auth/login`), CSRF origin verification, sliding-window rate limiting, and security headers.
   - **Broker Auto-Trading Disabled**: Exness, MT4/MT5, and cTrader integrations are displayed as *Coming Soon (V4)* with all order execution strictly disabled in Version 1.

## Quick Start

```bash
cp .env.example .env.local
npm install
npm run typecheck
npm run lint
npm test
npm run build
npm run start
```
