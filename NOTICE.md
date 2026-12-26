# Licensing and attribution

The combined distribution of **cf-magpie-search** is released under the [GNU GPL, version 3](LICENSE) (`GPL-3.0-only`). This repository distributes source, not just a Worker bundle. The original MIT notices remain applicable to their respective portions.

- [Yrobot/cloudflare-search](https://github.com/Yrobot/cloudflare-search) — [GPL v3](https://github.com/Yrobot/cloudflare-search/blob/master/LICENSE), © Yrobot and contributors. The search engines in `src/engines/index.js` are ports, adapted for the Worker runtime and this project's provider registry. Changes include parsing, validation, timeout handling, error handling, caching and aggregation. See also `src/utils/`, `src/search.js` and the compatibility API.
- [guotree/magpie-websearch](https://github.com/guotree/magpie-websearch) — © 2026 guotree, [MIT notice](LICENSES/magpie-websearch-MIT.txt). The providers and MCP client were adapted to the Worker runtime, including configuration, timeout and key handling.
- Original cf-magpie-search contributions: © 2026 cf-magpie-search contributors, [original MIT notice](LICENSES/cf-magpie-search-MIT.txt). The historic notice is preserved here; it does not relicense GPL-covered material.

**2026-12-26 — v1.1.0.** Modified by the cf-magpie-search contributors. This release adds a responsive web UI and original landscape artwork, streamed previews, engine caching, improved configuration reads and regression tests. See `README.md` for development, test and deployment commands.
