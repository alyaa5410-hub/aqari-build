#!/usr/bin/env python3
"""Role credentials for one QA shard, without stored per-role secrets.

Staging: the 8 tagged role accounts exist on the staging project with
fixed emails and staff grants; credentials are derived deterministically
from the existing QA_STAGING_ANON_KEY secret (qa/derived_creds.py),
verified with a real Auth password login, then written to a chmod-600
file the shard script sources and deletes. No value is printed or
committed, and no new secret is needed. This covers staff roles
(admin/finance/support) too, because the accounts and grants were
created server-side on staging only.

Non-staging fallback: runtime self-seeding signup for non-staff roles
only (account born/dies inside the job); staff roles exit 3 and the
shard records NOT TESTED, never PASS.
"""
import json
import os
import secrets
import string
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from derived_creds import derived_creds  # noqa: E402

ROLE_TYPE = {
    "seller": "individual", "buyer": "seeker", "renter": "seeker",
    "lawyer": "lawyer", "office": "office",
}


def write_creds(email, password):
    out = os.environ.get("QA_CREDS_FILE", "qa-output/.creds.env")
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(f"QA_EMAIL={email}\nQA_PASSWORD={password}\n")


def verify_login(url, anon, email, password):
    body = json.dumps({"email": email, "password": password}).encode()
    req = urllib.request.Request(
        f"{url}/auth/v1/token?grant_type=password", data=body,
        method="POST",
        headers={"apikey": anon, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode())
    return bool(data.get("access_token"))


def main() -> int:
    role = sys.argv[1]
    url = os.environ["QA_SUPABASE_URL"].rstrip("/")
    anon = os.environ["QA_SUPABASE_ANON_KEY"]

    email, password = derived_creds(role)
    if email:
        try:
            ok = verify_login(url, anon, email, password)
        except Exception as e:  # noqa: BLE001 - reason goes to shard log
            print(f"seed_self: derived {role} login check failed: {e}")
            return 3
        if not ok:
            print(f"seed_self: derived {role} login returned no session")
            return 3
        write_creds(email, password)
        print(f"seed_self: derived tagged {role} account verified (staging)")
        return 0

    if role not in ROLE_TYPE:
        print(f"seed_self: role {role} cannot self-seed (staff role)")
        return 3
    run = os.environ.get("GITHUB_RUN_ID", "local")
    part = os.environ.get("QA_SHARD_PART") or secrets.token_hex(3)
    email = f"qa20261224.{role}.{run}.{part}@aqari-qa.example.com"
    alphabet = string.ascii_letters + string.digits
    password = "Qa1!" + "".join(secrets.choice(alphabet) for _ in range(20))
    body = json.dumps({
        "email": email, "password": password,
        "data": {"full_name": f"QA20261224 {role}",
                 "account_type": ROLE_TYPE[role]},
    }).encode()
    req = urllib.request.Request(
        f"{url}/auth/v1/signup", data=body, method="POST",
        headers={"apikey": anon, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:300]
        print(f"seed_self: signup failed for {role}: HTTP {e.code} {detail}")
        return 3
    except Exception as e:  # noqa: BLE001
        print(f"seed_self: signup failed for {role}: {e}")
        return 3
    if not data.get("access_token"):
        print(f"seed_self: no session for {role} "
              "(email confirmation likely enabled); NOT TESTED path")
        return 3
    write_creds(email, password)
    print(f"seed_self: created tagged {role} account for this run only")
    return 0


if __name__ == "__main__":
    sys.exit(main())
