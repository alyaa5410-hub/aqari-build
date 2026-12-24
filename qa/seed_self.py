#!/usr/bin/env python3
"""Runtime self-seeding of tagged QA accounts (no stored secrets).

Creates ONE account for the requested role inside this CI job only, via
Supabase Auth signup with the anon key, and writes credentials to a
chmod-600 file the shard script sources. The password is generated here,
never printed, never committed, and dies with the runner. Email is tagged
QA20261224 + run id so accounts are identifiable/disposable.

Limits (honest): seller/buyer/renter map to individual/seeker, lawyer and
office to their signup types. admin/finance/support CANNOT self-grant
staff roles through anon signup -- those shards fall back to GitHub
secrets if present, else NOT TESTED. If email confirmation is enabled,
signup returns no session and this exits 3 (shard records NOT TESTED with
the reason, never PASS).
"""
import json
import os
import secrets
import string
import sys
import urllib.error
import urllib.request

ROLE_TYPE = {
    "seller": "individual", "buyer": "seeker", "renter": "seeker",
    "lawyer": "lawyer", "office": "office",
}


def main() -> int:
    role = sys.argv[1]
    if role not in ROLE_TYPE:
        print(f"seed_self: role {role} cannot self-seed (staff role)")
        return 3
    url = os.environ["QA_SUPABASE_URL"].rstrip("/")
    anon = os.environ["QA_SUPABASE_ANON_KEY"]
    run = os.environ.get("GITHUB_RUN_ID", "local")
    # Unique per shard: run #3 had 5 shards per role all signing up the
    # SAME email in parallel (duplicate/rate-limit 400s). QA_SHARD_PART
    # is set by qa-shard.sh; random suffix covers local/manual runs.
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
    except Exception as e:  # noqa: BLE001 - reason goes to shard log
        print(f"seed_self: signup failed for {role}: {e}")
        return 3
    if not data.get("access_token"):
        print(f"seed_self: no session for {role} "
              "(email confirmation likely enabled); NOT TESTED path")
        return 3
    out = os.environ.get("QA_CREDS_FILE", "qa-output/.creds.env")
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(f"QA_EMAIL={email}\nQA_PASSWORD={password}\n")
    print(f"seed_self: created tagged {role} account for this run only")
    return 0


if __name__ == "__main__":
    sys.exit(main())
