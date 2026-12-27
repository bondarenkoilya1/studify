-- A missing owner requires explicit repair. Never guess ownership or delete rows.
ALTER TABLE shared_projects
    ALTER COLUMN user_id SET NOT NULL,
    DROP CONSTRAINT shared_projects_url_key,
    ADD CONSTRAINT shared_projects_user_url_key UNIQUE (user_id, url);

CREATE INDEX shared_projects_public_url_idx ON shared_projects (url, id DESC) WHERE is_public;
