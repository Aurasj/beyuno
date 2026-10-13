#!/bin/bash
set -euo pipefail
# Lab-only fresh cluster. No Supabase bootstrap, host port or real secret.
export PGDATA=/var/lib/postgresql/data/d2-lab
install -d -m 0700 -o postgres -g postgres "$PGDATA"
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  lab_pw=$(mktemp)
  printf '%s\n' 'd2-laboratory-only-not-a-production-secret' > "$lab_pw"
  chown postgres:postgres "$lab_pw"
  gosu postgres initdb -D "$PGDATA" -U d2_lab_owner --auth-local=trust --auth-host=scram-sha-256 --pwfile="$lab_pw" >/dev/null
  rm -- "$lab_pw"
fi
if [ "$(cat "$PGDATA/PG_VERSION")" != 17 ]; then exit 41; fi
exec gosu postgres postgres -D "$PGDATA" \
  -c cluster_name=d2-atomic-lab-243 -c listen_addresses='' \
  -c unix_socket_directories=/tmp -c timezone=UTC \
  -c track_commit_timestamp=on -c fsync=on -c synchronous_commit=on \
  -c shared_buffers=32MB -c work_mem=1MB -c max_connections=16 \
  -c max_wal_size=64MB -c min_wal_size=32MB -c wal_level=replica \
  -c max_wal_senders=2 -c max_replication_slots=2 \
  -c statement_timeout=15000 -c lock_timeout=4000
