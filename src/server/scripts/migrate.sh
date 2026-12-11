#!/bin/sh
# Applies the database schema: init.sql, then upgrades.sql. Station reads the psql steps below
# to run the same files with its bundled PostgreSQL.

set -e

if [ -z "$DATABASE_URL" ]; then
  DATABASE_URL="$(./node_modules/.bin/tsx scripts/print-database-url.ts)"
  export DATABASE_URL
fi

# init.sql creates the base schema for a new database; upgrades.sql then brings any database,
# new or from an older release, up to date. Both are safe to run on every start.
psql -v ON_ERROR_STOP=1 "$DATABASE_URL" -f migrations/init.sql
psql -v ON_ERROR_STOP=1 "$DATABASE_URL" -f migrations/upgrades.sql

echo "Migrations completed successfully"
