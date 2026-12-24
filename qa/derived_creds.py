#!/usr/bin/env python3
"""Deterministic derived QA role credentials (staging only, no new secrets).

The 8 tagged role accounts already exist on the staging project with
fixed emails qa20261224.<role>@aqari-qa.example.com and staff grants in
profiles/platform_staff. Their passwords are derived from the existing
QA_STAGING_ANON_KEY Actions secret (exposed to shards as
QA_SUPABASE_ANON_KEY): sha256(anon + ":aqari-qa-derived-v1:" + role).
No credential value is stored in the repo, printed, or needed as a new
secret. Derivation is refused outside staging (QA_ENV_NAME != staging)
so production shards can never use it; production still requires real
QA_<ROLE>_EMAIL/PASSWORD secrets.
"""
import hashlib
import os

ROLES = ("seller", "buyer", "renter", "lawyer", "office",
         "admin", "finance", "support")


def derived_email(role):
    return f"qa20261224.{role}@aqari-qa.example.com"


def derived_password(role, anon_key):
    digest = hashlib.sha256(
        f"{anon_key}:aqari-qa-derived-v1:{role}".encode()).hexdigest()
    return "Qa1!" + digest[:28]


def derived_creds(role):
    """(email, password) on staging with anon key present, else (None, None)."""
    if role not in ROLES:
        return None, None
    if os.environ.get("QA_ENV_NAME", "") != "staging":
        return None, None
    anon = os.environ.get("QA_SUPABASE_ANON_KEY", "")
    if not anon:
        return None, None
    return derived_email(role), derived_password(role, anon)
