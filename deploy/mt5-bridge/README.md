# GoldVision AI â€” Windows MT5 Demo Bridge

Supports **both** deployment options with **zero inbound ports**:
1. **Option A: Separate Windows x64 VPS** (24/5 automated execution)
2. **Option B: Local Windows PC Host** (on-demand / desktop trading)

Only **one** bridge host is active per `TradingAccount` at a time (`activeBridgeHostId` lock).

## Setup (Python MT5 Bridge â€” Recommended)
1. Install MetaTrader 5 (x64) on Windows and log in to a **DEMO** account with `XAUUSD`.
2. Install Python 3.11+ and `pip install MetaTrader5`.
3. In GoldVision AI (`POST /api/bridge/hosts`), pair a host (`WINDOWS_VPS` or `WINDOWS_PC`) to obtain your one-time `GOLDVISION_BRIDGE_TOKEN` and `GOLDVISION_BRIDGE_HMAC_SECRET`.
4. Set environment variables and run:
   ```powershell
   $env:GOLDVISION_BRIDGE_URL="https://tostrade.annoymous.com"
   $env:GOLDVISION_BRIDGE_TOKEN="<your-token>"
   $env:GOLDVISION_BRIDGE_HMAC_SECRET="<your-hmac-secret>"
   python goldvision_mt5_bridge.py
   ```
