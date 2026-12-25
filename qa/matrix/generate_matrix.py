#!/usr/bin/env python3
"""Generate role x screen x pressable matrix from app source (read-only).
Usage: generate_matrix.py [source_root] [out_dir]
Denominator only; every row starts NOT TESTED. Money/sign/delete rows are
marked DENY (never pressed by automation). Staging tagged accounts only."""
import csv, re, sys
from pathlib import Path
root = Path(sys.argv[1] if len(sys.argv)>1 else ".")
out = Path(sys.argv[2] if len(sys.argv)>2 else Path(__file__).parent)
ROLES_BY_PATH = [
 ("admin", "admin,finance,support"), ("staff", "admin,support"),
 ("lawyer", "lawyer,admin"), ("office", "office,admin"),
 ("add-listing", "seller,office"), ("edit-listing", "seller,office"),
 ("my-listings", "seller,office"), ("auth", "guest"),
 ("onboarding", "guest"), ("request-property", "buyer,renter"),
 ("offer", "buyer,renter,seller"), ("chat", "buyer,renter,seller,lawyer"),
 ("deal", "buyer,renter,seller,lawyer,finance"), ("contract", "buyer,seller,lawyer"),
 ("witness", "witness"), ("premium", "seller,office,lawyer"),
]
DENY = re.compile(r"pay|deposit|payout|refund|sign|delete|remove|حذف|دفع|عربون|صرف|استرداد|توقيع|اشتراك", re.I)
PRESS = re.compile(r"onPress\s*=")
LABEL = re.compile(r"""(?:accessibilityLabel|testID)\s*=\s*[{"']([^}"']+)""")
rows=[]
for area in ("app","src/components"):
    for f in sorted((root/area).rglob("*.tsx")):
        text=f.read_text(errors="ignore")
        rel=str(f.relative_to(root))
        roles=next((r for k,r in ROLES_BY_PATH if k in rel), "guest,seller,buyer,renter,lawyer,office,admin,finance,support")
        for i,line in enumerate(text.splitlines(),1):
            if PRESS.search(line):
                m=LABEL.search(line)
                label=m.group(1) if m else ""
                rows.append({"role":roles,"screen":rel,"line":i,"label":label,
                             "action":"DENY" if DENY.search(line+label) else "press",
                             "method":"maestro+crawler; appium-fallback","status":"NOT TESTED"})
out.mkdir(parents=True,exist_ok=True)
with open(out/"MATRIX.csv","w",newline="") as fh:
    w=csv.DictWriter(fh,fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
deny=sum(r["action"]=="DENY" for r in rows)
screens=len({r["screen"] for r in rows})
(out/"MATRIX.md").write_text(
 f"# مصفوفة دور × شاشة × زر — مقام فقط (NOT TESTED)\n\n"
 f"- مواقع ضغط: {len(rows)} في {screens} ملف شاشة/مكوّن\n"
 f"- ممنوعة على الأتمتة (مال/توقيع/حذف): {deny}\n"
 f"- الطريقة: Maestro أولًا + الزاحف، وAppium لسد الثغرات، staging فقط بحسابات موسومة.\n"
 f"- التفاصيل صفًا صفًا في MATRIX.csv؛ لا PASS إلا بضغط فعلي موثق في تقرير تشغيل.\n")
print(f"rows={len(rows)} screens={screens} deny={deny}")
