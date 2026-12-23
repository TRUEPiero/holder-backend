set -eu
export PGUSER=test
snapshot() {
    psql -XAt -v ON_ERROR_STOP=1 -d "$1" <<'SQL'
SELECT id, "project_id", balance FROM cashbox ORDER BY id;
SELECT id, cashbox_id, author_id, amount, type FROM "transaction" ORDER BY id;
SELECT id, "expenseId", "incomeId" FROM transfer ORDER BY id;
SQL
}

schedule_snapshot() {
    psql -XAt -v ON_ERROR_STOP=1 -d "$1" <<'SQL'
SELECT * FROM budget_schedule ORDER BY id;
SELECT * FROM budget_run ORDER BY id;
SELECT * FROM budget_conflict ORDER BY "runId";
SELECT * FROM budget_consent ORDER BY "scheduleId", "userId";
SQL
}

assistant_snapshot() {
    psql -XAt -v ON_ERROR_STOP=1 -d "$1" <<'SQL'
SELECT "projectId", "activeVersion", revision FROM assistant_rule_set ORDER BY "projectId";
SELECT * FROM assistant_rule_version ORDER BY "projectId", version;
SELECT id, "projectId", "editorId", revision, "baseVersion", "engineVersion", "restoredFrom", payload, "updatedAt" FROM assistant_rule_draft ORDER BY id;
SELECT * FROM assistant_rule_preview WHERE id <> 'restore' ORDER BY id;
SQL
}

case "$1" in
restore)
    psql -XAt -v ON_ERROR_STOP=1 -d holder_test -c 'SELECT * FROM job_retention ORDER BY job' > /tmp/guards-before
    test -s /tmp/guards-before
    snapshot holder_test > /tmp/before
    schedule_snapshot holder_test > /tmp/schedules-before
    test -s /tmp/schedules-before
    psql -XAt -v ON_ERROR_STOP=1 -d holder_test -c 'SELECT * FROM category_budget ORDER BY id' > /tmp/budgets-before
    test -s /tmp/budgets-before
    test "$(wc -l < /tmp/before)" -ge 5
    test "$(psql -XAt -d holder_test -c 'SELECT count(*) FROM transfer WHERE "expenseId" IS NOT NULL AND "incomeId" IS NOT NULL')" -ge 1
    # Restore a complete current database and separately exercise adoption of legacy DDL.
    psql -XAt -v ON_ERROR_STOP=1 -d holder_test <<'SQL'
SELECT id, owner_id FROM project WHERE id NOT IN (SELECT "projectId" FROM assistant_rule_set) ORDER BY id LIMIT 1 \gset
INSERT INTO assistant_rule_set VALUES (:id, 1, 1);
INSERT INTO assistant_rule_version ("projectId", version, "engineVersion", "authorId", payload, reason, digest)
VALUES (:id, 1, 1, :owner_id, '{"overrides":{"A01":{"enabled":false}},"customRules":[]}', 'restore', 'fixture');
INSERT INTO assistant_rule_draft (id, "projectId", "editorId", "baseVersion", "engineVersion", payload, "updatedAt")
VALUES ('restore', :id, :owner_id, 1, 1, '{"overrides":{},"customRules":[]}', now());
INSERT INTO assistant_rule_preview VALUES ('restore', 'restore', 1, 'fixture', 'UTC', now()-interval '1 day', now(), false, now()+interval '10 minutes');
SQL
    psql -XAt -v ON_ERROR_STOP=1 -d holder_test -c 'SELECT * FROM operation_delivery ORDER BY id' > /tmp/operations-before
    test -s /tmp/operations-before
    assistant_snapshot holder_test > /tmp/assistant-before
    pg_dump -Fc -d holder_test -f /backups/fixture.dump
    psql -XAt -v ON_ERROR_STOP=1 -d holder_test -c 'SELECT * FROM budget_subscription ORDER BY id' > /tmp/alerts-before
    createdb restored
    pg_restore -e -d restored /backups/fixture.dump
    createdb legacy
    psql -v ON_ERROR_STOP=1 -d legacy -f /migrations/0001_baseline/migration.sql >/dev/null
    psql -v ON_ERROR_STOP=1 -d legacy -f /checks/legacy-tags.sql
    createdb -T legacy drift
    psql -v ON_ERROR_STOP=1 -d drift -c 'ALTER TABLE cashbox ADD COLUMN unexpected integer'
    ;;
compare)
    psql -XAt -v ON_ERROR_STOP=1 -d restored -c 'SELECT * FROM job_retention ORDER BY job' > /tmp/guards-after
    diff /tmp/guards-before /tmp/guards-after
    test "$(psql -XAt -d restored -c "SELECT count(*) FROM pg_trigger WHERE tgname='job_period_guard' AND tgenabled='O'")" -eq 1
    psql -XAt -v ON_ERROR_STOP=1 -d restored -c 'SELECT * FROM operation_delivery ORDER BY id' > /tmp/operations-after
    diff /tmp/operations-before /tmp/operations-after
    assistant_snapshot restored > /tmp/assistant-after
    diff /tmp/assistant-before /tmp/assistant-after
    snapshot restored > /tmp/after
    schedule_snapshot restored > /tmp/schedules-after
    diff /tmp/schedules-before /tmp/schedules-after
    psql -XAt -v ON_ERROR_STOP=1 -d restored -c 'SELECT * FROM category_budget ORDER BY id' > /tmp/budgets-after
    diff /tmp/budgets-before /tmp/budgets-after
    diff /tmp/before /tmp/after
    cat /tmp/after
    psql -XAt -v ON_ERROR_STOP=1 -d restored -c 'SELECT * FROM budget_subscription ORDER BY id' > /tmp/alerts-after
    diff /tmp/alerts-before /tmp/alerts-after
    echo "T01.1 restored ledger matches"
    ;;
unchanged)
    test "$(psql -XAt -v ON_ERROR_STOP=1 -d legacy -c 'SELECT (SELECT count(*) FROM assistant_preference) + (SELECT count(*) FROM assistant_project_preference) + (SELECT count(*) FROM assistant_rule_set)')" -eq 0
    test "$(psql -XAt -v ON_ERROR_STOP=1 -d legacy -c 'SELECT count(*) FROM operation_subscription')" -eq 0
    snapshot drift > /tmp/drift
    snapshot legacy > /tmp/legacy
    diff /tmp/drift /tmp/legacy
    test "$(psql -XAt -d legacy -c 'SELECT count(*) FROM transaction_tag WHERE "legacyId"=1')" -eq 2
    test "$(psql -XAt -d legacy -c 'SELECT count(*) FROM "transaction" t JOIN cashbox c ON c.id=t.cashbox_id JOIN transaction_tag g ON g.id=t.tag_id AND g."projectId"=c.project_id')" -eq 3
    echo "T17 shared tag split, all links preserved"
    test "$(psql -XAt -d drift -c "SELECT to_regclass('public._prisma_migrations') IS NULL")" = t
    echo "T01.2 no history or ledger writes"
    ;;
*) exit 1 ;;
esac
