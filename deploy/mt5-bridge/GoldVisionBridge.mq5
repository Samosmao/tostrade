//+------------------------------------------------------------------+
//| GoldVisionBridge.mq5 â€” DEMO ONLY XAUUSD Outbound Bridge EA       |
//| Note: Add https://tostrade.annoymous.com to MT5 WebRequest list. |
//+------------------------------------------------------------------+
#property strict
input string InpBaseUrl       = "https://tostrade.annoymous.com";
input string InpBearerToken   = "";
input int    InpPollSeconds   = 2;
input int    InpMagicNumber   = 20261118;

int OnInit()
{
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO)
   {
      Alert("GoldVisionBridge BLOCKED: Real-money account detected. DEMO ONLY.");
      return(INIT_FAILED);
   }
   if(StringFind(_Symbol, "XAUUSD") < 0)
   {
      Alert("GoldVisionBridge BLOCKED: Attach only to XAUUSD chart.");
      return(INIT_FAILED);
   }
   EventSetTimer(MathMax(1, InpPollSeconds));
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason) { EventKillTimer(); }

void OnTimer()
{
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO) return;
   // Note: MQL5 WebRequest requires HMAC-SHA256 signing via CryptEncode(CRYPT_HASH_SHA256)
   // or use the companion goldvision_mt5_bridge.py on the same Windows host for full HMAC-SHA256.
   Comment(StringFormat("GoldVision DEMO Bridge Active | %s | Equity: %.2f",
           _Symbol, AccountInfoDouble(ACCOUNT_EQUITY)));
}
