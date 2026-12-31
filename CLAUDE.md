# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

VS Code extension for cnx, a safer C for embedded systems. Provides syntax highlighting, live C preview, IntelliSense, and error diagnostics for `.cnx` files. The extension communicates with the cnx transpiler via JSON-RPC (`cnx --serve`).

## Commands

```bash
npm run compile       # Bundle TypeScript with esbuild
npm run watch         # Watch mode for development
npm run lint          # Run oxlint
npm run lint:fix      # Auto-fix linting issues
npm run typecheck     # TypeScript type checking (runs in CI Static Analysis)
npm run prettier:check # Check formatting
npm run prettier:fix  # Auto-format code
npm run cspell:check  # Spelling; new words go in .cspell.json
npm test              # Run Vitest tests (unit + real-server integration)
npm run test:coverage # Tests with v8 coverage
npm run test:vscode   # Tests inside a real VS Code (needs a display: xvfb-run -a)
npm run package       # Create .vsix package
```

To debug: Open in VS Code and press F5.

## CI Workflow

`pr-checks.yml` runs parallel jobs: lint + build first, then tests + package.
Always run `npm run prettier:fix` before committing new files.
SonarCloud analysis runs via `sonarqube-scan-action@v5` (requires SONAR_TOKEN secret).
The unit-test job installs the transpiler with `npm i -g @smeltworks/cnx`, so integration tests run against the latest published cnx.

## Packaging

VS Code marketplace requires PNG icons - `images/icon.png` (not SVG). Both icons come from `smeltworks/smeltworks.github.io` `brand/`.

The VSIX holds only `package.json`, `README.md`, `LICENSE`, `language-configuration.json` and the `dist/`, `images/`, `snippets/` and `syntaxes/` folders. `.vscodeignore` names everything else, and `src/__tests__/packagedFiles.test.ts` fails when another file would ship: a new file or folder at the root needs a `.vscodeignore` line.

## Releasing

`publish.yml` runs on a `v*.*.*` tag and publishes as `smeltworks.cnx` through Marketplace trusted publishing (GitHub OIDC, no token secret). The repository is `vscode-cnx`; the extension's `name` is `cnx` and its display name is `cnx vscode support`. The removed `vscode-cnx` still holds the display name `cnx`, and `cnx Language Support` is too like other names: the Marketplace refused both on 2026-12-31 (#24).

1. Set `version` in `package.json` and merge that to `main`.
2. Tag that commit `v<version>` and push the tag.

The Marketplace gets the version in `package.json`, not the tag's, so the workflow's first step (`.github/scripts/check-tag-matches-version.sh`) stops a tag that names another version. `vsce publish` reports success when the upload is accepted, before the Marketplace verifies the package, so the last step (`.github/scripts/wait-for-marketplace-listing.sh`) waits for the Marketplace to verify the version and fails when it does not. That takes about 7 minutes. `vsce show` reports a version as soon as it is uploaded, so the script counts a version only once it has the flag 1 ("validated"). The GitHub release with the VSIX is made before that wait.

A run that already published cannot be run again: the publish step fails because the version exists.

**Never remove the extension in the Marketplace.** A removed extension's name cannot be used again, by anyone, its own publisher included ([microsoft/vsmarketplace#1708](https://github.com/microsoft/vsmarketplace/discussions/1708)). To take a version or the listing down, unpublish it. A removal is how the name `vscode-cnx` was lost on 2026-12-28, and why the extension is `smeltworks.cnx` (#24).

## Architecture

### Extension Activation Flow

1. Start `CnxServerClient` (JSON-RPC to `cnx --serve` binary)
2. Initialize `WorkspaceIndex` for cross-file symbol lookup
3. Register IDE providers (completion, hover, definition, preview)
4. Set up file watchers and event handlers

### Key Components

| Component           | File                                | Purpose                                                                   |
| ------------------- | ----------------------------------- | ------------------------------------------------------------------------- |
| CnxServerClient     | `src/server/CnxServerClient.ts`     | JSON-RPC client to transpiler; spawns `cnx --serve`                       |
| resolveServerBinary | `src/server/resolveServerBinary.ts` | Finds the `cnx` command; holds the install hint                           |
| WorkspaceIndex      | `src/state/WorkspaceIndex.ts`       | Singleton for workspace-wide symbol indexing                              |
| WorkspaceScanner    | `src/state/WorkspaceScanner.ts`     | Indexes files and follows their includes                                  |
| SymbolCache         | `src/state/SymbolCache.ts`          | Per-file symbol caching with staleness detection                          |
| SymbolResolver      | `src/state/SymbolResolver.ts`       | Resolves a word or a dot-chain to a symbol                                |
| ScopeTracker        | `src/state/ScopeTracker.ts`         | Finds the scope, function or register block around a line                 |
| parametersAndLocals | `src/state/parametersAndLocals.ts`  | Binds a name to a function's parameter or local at a position             |
| structInitializer   | `src/state/structInitializer.ts`    | Finds the target of a struct initializer's label; tells where a type goes |
| IncludeResolver     | `src/state/IncludeResolver.ts`      | Resolves `#include` to file paths; blocks path traversal                  |
| CompletionProvider  | `src/display/CompletionProvider.ts` | IntelliSense for keywords, types, symbols                                 |
| HoverProvider       | `src/display/HoverProvider.ts`      | Tooltips with type info and documentation                                 |
| DefinitionProvider  | `src/display/DefinitionProvider.ts` | Go-to-definition (Ctrl+Click, F12)                                        |
| PreviewProvider     | `src/display/PreviewProvider.ts`    | Live C preview webview with scroll sync                                   |
| toDiagnostic        | `src/display/toDiagnostic.ts`       | One transpiler error as an editor diagnostic (code, help, range)          |

### Dependency Injection

- `ExtensionContext` (`src/ExtensionContext.ts`) provides shared access to server client
- `WorkspaceIndex` is a singleton with `setServerClient()` for late binding
- Providers receive context for server access

### Document Processing

- **Validation**: `serverClient.transpile()` on open + debounced on change → diagnostics
- **Transpilation**: Debounced 500ms → writes `.c`/`.cpp` output file
- **Indexing**: `serverClient.parseSymbols()` → stores in SymbolCache
- **Preview**: Debounced 300ms → shows transpiled C in webview

### Symbol Names From the Server

`parseSymbols` gives every symbol three names, and they join differently:

- `id` / `parentId` join with a dot: `Motor.State.IDLE`. **Member lookup matches on `parentId`.**
- `fullName` / `parent` join a scope and its member with `__` (ADR-063): `Motor__State__IDLE`. Struct, bitmap and register members keep a dot after their type: `Motor__Flags.ready`.
- A variable's `type` names a scoped type in full: `Motor__State`.

`QUALIFIED_NAME_SEPARATOR` (`src/constants/qualifiedNameSeparator.ts`) is the `__`. Never join names with a single underscore.

### Parameters and Locals

From cnx 0.5.1 on, `parseSymbols` also sends a function's parameters and locals, as kinds `parameter` and `local`:

- `id` adds where the name is declared: `doubled.level@5:16`. `parentId` is the function, and `fullName` is the bare name.
- `visibleIn` is the frame the name can be used in. `declarationExtent` is the whole declaration: the name binds once it closes, so `u32 x <- x + 1;` reads an outer `x`. Lines count from 1, columns from 0, and a span's end is past it.

`findParameterOrLocal` (`src/state/parametersAndLocals.ts`) binds a bare name from those spans, before a scope member or a global of the same name. Never read blocks or declarations from the text to do this: that would copy cnx's name resolution (#38).

The text is read for a name's place only, in `src/state/structInitializer.ts`, because the server does not say what role a name has:

- A struct initializer's label (`{speed: 1}`) is a field, never a parameter or local. `findInitializerTarget` gives the initializer's target as a chain (`["global", "settings"]`, or `["chosen", "limits"]` for a struct inside a struct), over several lines too, and `walkChain` resolves it.
- A name followed by another name (`Config settings`) stands where a type goes, so `isFollowedByName` keeps a parameter or local of the type's name out.

A parameter or local names its function as parent but is not its member. Every lookup by parent goes through `withoutParametersAndLocals`, and `WorkspaceScanner` keeps them out of the index, which is what other files see.

### Dual-Cache Symbol Architecture

WorkspaceIndex uses two separate SymbolCaches:

- `cache` — `.cnx` files (parsed via `parseSymbols()`)
- `headerCache` — C/C++ headers (parsed via `parseCHeader()`)

When modifying symbol resolution, ensure the correct cache is queried based on file extension. `.cnx` includes must route through `indexFile()` (not `indexHeaderFile()`). `getIncludedSymbols()` checks both caches.

### ReDoS-Safe String Parsing

SonarCloud rule S5852 flags regexes with nested quantifiers. Use utilities in `src/state/utils.ts` instead:

- `extractTrailingWord(str)` — replaces `/(\w+)$/`
- `parseMemberAccessChain(linePrefix)` — replaces `/((?:\w+\.)+)\s*(\w*)$/`
- `stripComments(line)` — uses `indexOf`/`substring` instead of regex

When adding new regexes, avoid patterns like `(\w+)+`, `(a+)+`, or `([^"\\]|\\.)*` that cause catastrophic backtracking.

### Graceful Degradation

Without transpiler: syntax highlighting + snippets still work, and a warning names the package to install. Server crash: auto-restart once.

## Keeping Up With cnx

The language changes faster than this extension. When cnx adds, removes or rejects a keyword, change all of:

- `syntaxes/cnx.tmLanguage.json` — the word patterns
- `src/display/CompletionProvider.ts` — `KEYWORDS`, `TYPES`, `ACCESS_MODIFIERS`, `LITERALS`
- `src/display/HoverProvider.ts` — `KEYWORD_INFO`
- `snippets/cnx.json`

`src/__tests__/grammar.test.ts` pins the grammar's words. `src/__tests__/snippets.integration.test.ts` transpiles every snippet with the real server, so a snippet cnx rejects fails the build; a new snippet needs an entry in its `HOSTS` table.

## Testing

Tests sit beside the code in `__tests__/` folders; shared helpers and fixtures are in `src/__tests__/`. Files named `*.integration.test.ts` use the real server.

`src/__tests__/extension.test.ts` runs `activate()` against the vscode mock with a stand-in transpiler. A new test takes the mock's own helpers through `const editor = vscode as unknown as typeof import("../__mocks__/vscode")`, which typechecks cleanly.

```bash
npm test                # All Vitest tests
npx vitest run src/state/__tests__/utils.test.ts  # Single file
xvfb-run -a npm run test:vscode   # src/test/: inside a real VS Code
```

### Integration Tests

Integration tests use the **real `cnx --serve` server** with mocked vscode API. They auto-skip via `describeIntegration` when the `cnx` binary is unavailable, so check the test count when a run looks too fast.

They are written for the latest published cnx, which is what CI installs. With an older `cnx` on the PATH, the tests that need newer data fail: the parameter and local tests need 0.5.1.

**Gotcha:** `cnx` checks `process.env.VITEST` and exits early when set. Integration tests must clear VITEST env vars before spawning the server — see `helpers.ts:startServerClient()`.

**Gotcha:** `transpile` fails with E0515 unless the program names a target. A fixture needs `#pragma target host`, or a `cnx.config.json` with `"target"` in the folder passed to `initialize()`. `parseSymbols` needs neither.

Fixture `.cnx` files live in `src/__tests__/fixtures/`.

## cnx Transpiler

The extension requires the cnx transpiler:

```bash
npm i -g @smeltworks/cnx              # global
npm i --save-dev @smeltworks/cnx      # local
```

Server discovery order: `cnx.serverPath` setting → workspace `node_modules/.bin/cnx` → `cnx` on PATH. The retired `c-next` package and its `cnext` command are never used: that binary stops at 0.4.0 and does not read `cnx.config.json`.

## File Structure

```
src/
├── extension.ts          # Main entry, orchestration, event handlers
├── ExtensionContext.ts   # Shared context/DI
├── constants/            # One named constant per file
├── server/               # JSON-RPC client and transpiler lookup
├── state/                # Indexing, caching, include and symbol resolution
├── display/              # IDE feature providers, diagnostics, preview
├── types/                # Shared TypeScript interfaces (ISymbolInfo)
├── __tests__/            # Shared test helpers, fixtures, grammar/manifest/snippet tests
└── test/                 # Tests that run inside a real VS Code
syntaxes/                 # TextMate grammar
snippets/                 # Code snippets
```
