#!/usr/bin/env python3
"""Appium fallback (stdlib WebDriver client) — سد ثغرات Maestro فقط.
Staging guard: QA_ENV must equal staging. Denylist: money/sign/delete.
Usage: QA_ENV=staging appium_fallback.py --labels الرئيسية,بحث --out DIR
Requires a local/CI Appium server (APPIUM_URL, default http://127.0.0.1:4723)
with UiAutomator2 driver; no account, no external vision service."""
import argparse, base64, json, os, re, sys, urllib.request
from pathlib import Path
DENY=re.compile(r"pay|deposit|payout|refund|sign|delete|حذف|دفع|عربون|صرف|استرداد|توقيع",re.I)
def req(method,url,body=None):
    r=urllib.request.Request(url,data=json.dumps(body).encode() if body else None,
        headers={"Content-Type":"application/json"},method=method)
    with urllib.request.urlopen(r,timeout=120) as resp: return json.load(resp)
def main():
    if os.environ.get("QA_ENV")!="staging":
        print("REFUSED: QA_ENV must be staging"); return 2
    ap=argparse.ArgumentParser(); ap.add_argument("--labels",required=True)
    ap.add_argument("--out",default="appium-out"); a=ap.parse_args()
    base=os.environ.get("APPIUM_URL","http://127.0.0.1:4723")
    caps={"capabilities":{"alwaysMatch":{"platformName":"Android",
      "appium:automationName":"UiAutomator2","appium:appPackage":"com.aqari.app",
      "appium:noReset":True,"appium:newCommandTimeout":300}}}
    sid=req("POST",base+"/session",caps)["value"]["sessionId"]
    out=Path(a.out); out.mkdir(parents=True,exist_ok=True); results=[]
    try:
        for label in [x.strip() for x in a.labels.split(",") if x.strip()]:
            if DENY.search(label):
                results.append({"label":label,"status":"NOT TESTED","reason":"denylist"}); continue
            try:
                el=req("POST",f"{base}/session/{sid}/element",
                    {"using":"xpath","value":f"//*[@text='{label}' or @content-desc='{label}']"})["value"]
                eid=next(iter(el.values()))
                req("POST",f"{base}/session/{sid}/element/{eid}/click",{})
                shot=req("GET",f"{base}/session/{sid}/screenshot")["value"]
                (out/f"{label}.png").write_bytes(base64.b64decode(shot))
                results.append({"label":label,"status":"PASS"})
            except Exception as e:
                results.append({"label":label,"status":"FAIL (tool)","reason":str(e)[:200]})
    finally:
        try: req("DELETE",f"{base}/session/{sid}")
        except Exception: pass
    (out/"appium-results.json").write_text(json.dumps(results,ensure_ascii=False,indent=2))
    print(json.dumps(results,ensure_ascii=False))
    return 0 if all(r["status"]!="FAIL (tool)" for r in results) else 1
if __name__=="__main__": sys.exit(main())
