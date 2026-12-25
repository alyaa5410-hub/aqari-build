#!/usr/bin/env python3
import csv, subprocess, sys, tempfile
from pathlib import Path
here=Path(__file__).parent
with tempfile.TemporaryDirectory() as td:
    src=Path(td)/"src"; (src/"app/admin").mkdir(parents=True); (src/"src/components").mkdir(parents=True)
    (src/"app/admin/index.tsx").write_text('<Pressable onPress={pay} accessibilityLabel="دفع العربون"/>\n<Pressable onPress={go}/>\n')
    out=Path(td)/"out"
    r=subprocess.run([sys.executable,str(here/"generate_matrix.py"),str(src),str(out)],capture_output=True,text=True)
    assert r.returncode==0, r.stderr
    rows=list(csv.DictReader(open(out/"MATRIX.csv")))
    assert len(rows)==2 and rows[0]["action"]=="DENY" and rows[1]["action"]=="press", rows
    assert all(x["status"]=="NOT TESTED" for x in rows)
    assert "admin,finance,support" in rows[0]["role"]
print("test_matrix PASS")
