#!/bin/sh
set -eu
# Catalog aggregates require no application grants or access to pg_stat_activity.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'studify_metrics') THEN
        CREATE ROLE studify_metrics LOGIN CONNECTION LIMIT 3;
    END IF;
END $$;
ALTER ROLE studify_metrics SET statement_timeout = '5s';
GRANT CONNECT ON DATABASE studify TO studify_metrics;
SQL
# psql hashes the password client-side and reads it from stdin without a TTY.
printf '%s\n%s\n' "$METRICS_PASSWORD" "$METRICS_PASSWORD" |
    psql -X -v ON_ERROR_STOP=1 -c '\password studify_metrics'
