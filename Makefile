.PHONY: prepare.docker prepare.podman db fmt-terraform test verify

prepare.docker:
	docker compose up -d
	@sleep 2
	$(MAKE) db

prepare.podman:
	podman-compose up -d
	@sleep 2
	$(MAKE) db

db:
	bun run db:migrate

test:
	bun test

verify:
	bun run verify

fmt-terraform:
	terraform fmt --recursive
