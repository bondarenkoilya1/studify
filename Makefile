ifneq (,$(wildcard .env))
include .env
export
endif

ifeq ($(strip $(POSTGRES_USER)),)
POSTGRES_USER = studify
endif
ifeq ($(strip $(POSTGRES_DB)),)
POSTGRES_DB = studify
endif
ifeq ($(strip $(POSTGRES_HOST_PORT)),)
POSTGRES_HOST_PORT = 4444
endif

MIGRATE_ENV = PGHOST=127.0.0.1 PGPORT="$(POSTGRES_HOST_PORT)" PGUSER="$(POSTGRES_USER)" \
  PGDATABASE="$(POSTGRES_DB)" PGPASSWORD="$$POSTGRES_PASSWORD" \
  MIGRATIONS_DIR=backend/migrations

.PHONY: env check-docker-env check-postgres-env docker-up docker-down docker-ps docker-logs migrate-up migrate-status migrate-baseline migrate-test backend-run backend-test

env:
	test -f .env || (umask 077 && cp .env.example .env)

check-postgres-env:
	@test -n "$$POSTGRES_PASSWORD" || (echo "POSTGRES_PASSWORD is required in .env" >&2; exit 1)

check-docker-env: check-postgres-env
	@test -n "$$JWT_ACCESS_SECRET" || (echo "JWT_ACCESS_SECRET is required in .env"; exit 1)
	@test -n "$$JWT_REFRESH_SECRET" || (echo "JWT_REFRESH_SECRET is required in .env"; exit 1)
	@test -n "$$TOTP_ENCRYPTION_KEY" || (echo "TOTP_ENCRYPTION_KEY is required in .env (generate: openssl rand -base64 32)"; exit 1)

docker-up: check-docker-env
	docker compose up --build -d

docker-down:
	docker compose down

docker-ps:
	docker compose ps

docker-logs:
	docker compose logs -f

migrate-up migrate-status migrate-baseline: check-postgres-env
	@$(MIGRATE_ENV) sh deploy/staging/migrate.sh $(@:migrate-%=%)

migrate-test: check-postgres-env
	@COPYFILE_DISABLE=1 tar -cf - backend/migrations deploy/staging/migrate.sh scripts/test-migrations.sh | \
	  docker compose exec -T postgres sh -ec '\
	    work=$$(mktemp -d); cd "$$work"; trap "rm -rf $$work" EXIT; \
	    tar -xf -; PGUSER="$$POSTGRES_USER" sh scripts/test-migrations.sh'

backend-run:
	$(MAKE) -C backend run

backend-test:
	$(MAKE) -C backend test
