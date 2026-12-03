"""
GoldVision AI â€” Windows MT5 Demo Bridge (works on Separate Windows VPS or Local Windows PC)
Connects outbound via authenticated HTTPS + HMAC-SHA256 to https://tostrade.annoymous.com/api/bridge/*
Strictly enforces MT5 DEMO accounts and XAUUSD only.
"""
import hashlib
import hmac
import json
import os
import time
from datetime import datetime, timezone
from urllib import request as urllib_request
from urllib.error import HTTPError

import MetaTrader5 as mt5

BASE_URL = os.environ.get("GOLDVISION_BRIDGE_URL", "https://tostrade.annoymous.com").rstrip("/")
BEARER_TOKEN = os.environ["GOLDVISION_BRIDGE_TOKEN"]
HMAC_SECRET = os.environ["GOLDVISION_BRIDGE_HMAC_SECRET"]
SYMBOL = os.environ.get("GOLDVISION_MT5_SYMBOL", "XAUUSD")
BRIDGE_VERSION = "py-bridge-1.0.0"
POLL_SECONDS = float(os.environ.get("GOLDVISION_POLL_SECONDS", "2.0"))


def signed_request(method: str, path: str, body_obj: dict | None = None) -> dict:
    raw_body = json.dumps(body_obj, separators=(",", ":")) if body_obj is not None else ""
    ts = str(int(time.time()))
    payload = f"{ts}.{method.upper()}.{path}.{raw_body}".encode("utf-8")
    sig = hmac.new(HMAC_SECRET.encode("utf-8"), payload, hashlib.sha256).hexdigest()

    req = urllib_request.Request(
        f"{BASE_URL}{path}",
        data=raw_body.encode("utf-8") if method.upper() != "GET" else None,
        method=method.upper(),
        headers={
            "Authorization": f"Bearer {BEARER_TOKEN}",
            "X-Bridge-Timestamp": ts,
            "X-Bridge-Signature": sig,
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib_request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except HTTPError as err:
        detail = err.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"HTTP {err.code} on {path}: {detail}") from err


def assert_demo_account() -> mt5.AccountInfo:
    info = mt5.account_info()
    if info is None:
        raise RuntimeError("MT5 account_info() returned None")
    if info.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
        raise RuntimeError("SECURITY BLOCK: MT5 terminal is NOT a DEMO account. Refusing to run.")
    return info


def main() -> None:
    if not mt5.initialize():
        raise RuntimeError(f"MT5 initialize() failed: {mt5.last_error()}")

    print(f"[GoldVision Bridge] Connected to MT5. Enforcing DEMO + {SYMBOL}.")
    try:
        while True:
            info = assert_demo_account()
            sym = mt5.symbol_info(SYMBOL)
            tick = mt5.symbol_info_tick(SYMBOL)
            if sym and tick:
                signed_request(
                    "POST",
                    "/api/bridge/heartbeat",
                    {
                        "bridgeVersion": BRIDGE_VERSION,
                        "terminalBuild": str(mt5.version()[1]),
                        "accountMode": "DEMO",
                        "balance": float(info.balance),
                        "equity": float(info.equity),
                        "margin": float(info.margin),
                        "freeMargin": float(info.margin_free),
                        "leverage": int(info.leverage),
                        "contractSize": float(sym.trade_contract_size),
                        "volumeMin": float(sym.volume_min),
                        "volumeMax": float(sym.volume_max),
                        "volumeStep": float(sym.volume_step),
                        "bid": float(tick.bid),
                        "ask": float(tick.ask),
                        "spreadPoints": float(sym.spread),
                    },
                )

            pending = signed_request("GET", "/api/bridge/orders/pending").get("orders", [])
            for order in pending:
                if order.get("symbol") != "XAUUSD":
                    continue
                oid = order["id"]
                signed_request("POST", f"/api/bridge/orders/{oid}/ack", {})
                order_type = mt5.ORDER_TYPE_BUY if order["side"] == "BUY" else mt5.ORDER_TYPE_SELL
                price = tick.ask if order["side"] == "BUY" else tick.bid
                req_dict = {
                    "action": mt5.TRADE_ACTION_DEAL,
                    "symbol": SYMBOL,
                    "volume": float(order["requestedLots"]),
                    "type": order_type,
                    "price": float(price),
                    "sl": float(order["stopLoss"]),
                    "tp": float(order["takeProfit"]),
                    "deviation": 20,
                    "magic": 20261118,
                    "comment": f"GV:{oid[:16]}",
                    "type_time": mt5.ORDER_TIME_GTC,
                    "type_filling": mt5.ORDER_FILLING_IOC,
                }
                res = mt5.order_send(req_dict)
                if res and res.retcode == mt5.TRADE_RETCODE_DONE:
                    signed_request(
                        "POST",
                        f"/api/bridge/orders/{oid}/fill",
                        {
                            "status": "FILLED",
                            "mt5Ticket": str(res.order),
                            "fillPrice": float(res.price),
                            "filledLots": float(res.volume),
                        },
                    )
                else:
                    signed_request(
                        "POST",
                        f"/api/bridge/orders/{oid}/fill",
                        {
                            "status": "FAILED",
                            "rejectionReason": f"MT5 retcode={getattr(res, 'retcode', 'NONE')}",
                        },
                    )

            open_pos = mt5.positions_get(symbol=SYMBOL) or []
            pos_payload = [
                {
                    "mt5Ticket": str(p.ticket),
                    "symbol": "XAUUSD",
                    "side": "BUY" if p.type == mt5.POSITION_TYPE_BUY else "SELL",
                    "lots": float(p.volume),
                    "openPrice": float(p.price_open),
                    "currentPrice": float(p.price_current),
                    "stopLoss": float(p.sl) if p.sl > 0 else None,
                    "takeProfit": float(p.tp) if p.tp > 0 else None,
                    "unrealizedPnl": float(p.profit),
                    "swap": float(p.swap),
                    "openedAt": datetime.fromtimestamp(p.time, tz=timezone.utc).isoformat(),
                }
                for p in open_pos
            ]
            signed_request("POST", "/api/bridge/positions/sync", {"positions": pos_payload, "closedDeals": []})
            time.sleep(POLL_SECONDS)
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
