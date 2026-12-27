-- If multiple owners saved the same URL, the UNIQUE check aborts the
-- transaction. Preserve their records and restore a compatible backup instead.
BEGIN;
ALTER TABLE shared_projects
    ADD CONSTRAINT shared_projects_url_key UNIQUE (url),
    DROP CONSTRAINT shared_projects_user_url_key,
    ALTER COLUMN user_id DROP NOT NULL;
DROP INDEX shared_projects_public_url_idx;
COMMIT;
