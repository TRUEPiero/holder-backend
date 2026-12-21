BEGIN;

CREATE TABLE "job_retention" (
    "job" TEXT PRIMARY KEY,
    "through" TIMESTAMP(3)
);

CREATE INDEX "job_run_job_completedAt_period_idx" ON "job_run" ("job", "completedAt", "period");
CREATE INDEX "job_run_completedAt_job_period_idx" ON "job_run" ("completedAt", "job", "period");

-- Serialize new claims with pruning, including claims from older app versions.
CREATE FUNCTION guard_job_period() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    boundary TIMESTAMP(3);
BEGIN
    INSERT INTO job_retention (job) VALUES (NEW.job) ON CONFLICT DO NOTHING;
    SELECT "through" INTO boundary FROM job_retention WHERE job = NEW.job FOR SHARE;
    IF NEW.period <= boundary AND NOT EXISTS (
        SELECT 1 FROM job_run WHERE job = NEW.job AND period = NEW.period
    ) THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER job_period_guard BEFORE INSERT ON job_run
FOR EACH ROW EXECUTE FUNCTION guard_job_period();

COMMIT;
