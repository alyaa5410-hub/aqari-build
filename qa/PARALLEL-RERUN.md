# Parallel rerun (workflow edit needed — Ahmed browser)

qa/ already supports shards: QA_SHARD_COUNT / QA_SHARD_INDEX split
rerun-flows.txt round-robin; each shard runs on its own emulator,
strict PASS unchanged, completeness gate per shard.

Exact workflow change in .github/workflows/qa-one-day.yml:
1. Under `jobs.one-day:` add:
   strategy:
     fail-fast: false
     matrix:
       shard: [0, 1, 2, 3]
2. In the emulator step env add:
   QA_SHARD_INDEX: ${{ matrix.shard }}
   QA_SHARD_COUNT: "4"
3. Artifact/release names must include the shard to avoid collision:
   name: qa-one-day-${{ github.run_number }}-shard-${{ matrix.shard }}
   and TAG="qa-one-day-${GITHUB_RUN_NUMBER}-shard-${{ matrix.shard }}"
   (release step env needs QA_SHARD_INDEX passed similarly).

Note: 4 shards each rebuild/restore APK cache and seed staging
accounts in parallel; seed listing titles are timestamp-unique and
old-tagged cleanup is per seller account, so shards may close each
other's seed listing. Safer: 2 shards, or accept re-seed verify
retry already in qa-one-day.sh. API half runs in every shard —
set flow_set maestro-only for shards and run API once separately,
or accept duplicate API-05/32/37 checks (idempotent reads/guards).
