# cnx for VS Code

VS Code extension for [cnx](https://github.com/smeltworks/cnx), a safer C for embedded systems.

## Features

- **Syntax Highlighting** - Full syntax highlighting for `.cnx` files
- **Live C Preview** - See transpiled C code in real-time as you type
- **IntelliSense** - Autocomplete for keywords, types, scopes, and symbols
- **Go to Definition** - Jump to symbol definitions (Ctrl+Click or F12), a function's parameters and locals included (needs cnx 0.5.1 or newer)
- **Hover Information** - See type info and documentation on hover
- **Error Diagnostics** - Real-time error detection and reporting
- **Snippets** - Common code patterns for quick insertion
- **File Nesting** - Generated `.c`, `.cpp`, `.h` and `.hpp` files fold under their `.cnx` file in the Explorer (same folder only). A test's `.expected.*` files fold under its `.expected.c` file, or its `.expected.cpp` file when there is no `.c`

## Requirements

This extension requires the cnx transpiler to be installed:

```bash
npm install -g @smeltworks/cnx
```

Or install it locally in your project:

```bash
npm install --save-dev @smeltworks/cnx
```

## Extension Settings

| Setting                        | Default                       | Description                                        |
| ------------------------------ | ----------------------------- | -------------------------------------------------- |
| `cnx.serverPath`               | `""`                          | Custom path to cnx binary (auto-detected if empty) |
| `cnx.serverTimeout`            | `30000`                       | Request timeout in milliseconds                    |
| `cnx.transpile.generateCFile`  | `true`                        | Auto-generate .c file alongside .cnx               |
| `cnx.transpile.updateDelay`    | `500`                         | Delay before updating generated .c file            |
| `cnx.preview.updateDelay`      | `300`                         | Delay before updating preview                      |
| `cnx.preview.showLineNumbers`  | `true`                        | Show line numbers in preview                       |
| `cnx.includePaths`             | `[]`                          | Additional include paths for headers               |
| `cnx.sdkIncludePaths`          | `[]`                          | SDK include paths (e.g., Teensy, STM32)            |
| `cnx.indexing.excludePatterns` | `["**/node_modules/**", ...]` | Patterns to exclude from indexing                  |

## Commands

| Command                       | Keybinding     | Description                      |
| ----------------------------- | -------------- | -------------------------------- |
| cnx: Open Preview             | `Ctrl+Shift+V` | Open C preview in current editor |
| cnx: Open Preview to the Side | `Ctrl+K V`     | Open C preview in split view     |

## Architecture

This extension communicates with the cnx transpiler via a JSON-RPC server (`cnx --serve`). This provides:

- **Crash Isolation** - Transpiler crashes don't affect VS Code
- **Memory Isolation** - Transpiler memory is tracked separately
- **Small Bundle** - Extension is ~100KB (no parser bundled)

## Graceful Degradation

If the transpiler is not installed, the extension still provides:

- Syntax highlighting
- Snippets
- Language configuration (brackets, comments)

A warning will prompt you to install the transpiler for full functionality.

## Contributing

1. Clone this repository
2. Run `npm install`
3. Open in VS Code and press F5 to debug
4. Make changes and test

## License

MIT - See [LICENSE](LICENSE) for details.

## Related

- [cnx Transpiler](https://github.com/smeltworks/cnx) - The cnx language and transpiler
- [cnx Documentation](https://github.com/smeltworks/cnx/blob/main/docs/learn-cnx-in-y-minutes.md) - Learn cnx syntax
