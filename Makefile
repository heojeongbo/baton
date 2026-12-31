WAILS_VERSION = $(shell go list -m -f '{{.Version}}' github.com/wailsapp/wails/v2)
WAILS := $(HOME)/Library/Caches/Baton/bin/wails

.DEFAULT_GOAL := build

.PHONY: build dev check frontend tools cli install install-cli

cli:
	@mkdir -p build/bin
	CGO_ENABLED=0 go build -tags cli -trimpath -o build/bin/baton .

tools:
	@mkdir -p "$(dir $(WAILS))"
	@GOBIN="$(dir $(WAILS))" go install github.com/wailsapp/wails/v2/cmd/wails@$(WAILS_VERSION)

frontend:
	npm --prefix frontend ci --no-fund --no-audit
	npm --prefix frontend run build

build: tools frontend
	CGO_CFLAGS="$(CGO_CFLAGS) -mmacosx-version-min=13.0" CGO_LDFLAGS="$(CGO_LDFLAGS) -mmacosx-version-min=13.0" "$(WAILS)" build -s -trimpath -nosyncgomod
	codesign --verify --strict build/bin/Baton.app
	# On case-insensitive volumes Wails packages and removes its temporary Baton binary.
	$(MAKE) cli
	build/bin/baton --help >/dev/null

install-cli: cli
	@mkdir -p "$(HOME)/.local/bin"
	install -m 755 build/bin/baton "$(HOME)/.local/bin/baton"

install: build
	@mkdir -p "$(HOME)/Applications" "$(HOME)/.local/bin"
	ditto build/bin/Baton.app "$(HOME)/Applications/Baton.app"
	codesign --verify --strict "$(HOME)/Applications/Baton.app"
	install -m 755 build/bin/baton "$(HOME)/.local/bin/baton"

dev: tools
	"$(WAILS)" dev

check:
	npm --prefix frontend ci --no-fund --no-audit
	npm --prefix frontend test
	go vet ./...
	go vet -tags cli ./...
	go test -race -tags cli,integration -timeout=60s ./...
	go test -race -tags integration -timeout=60s ./...
