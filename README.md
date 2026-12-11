# dsh-search-ddg

Keyless DuckDuckGo web search for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH).

A zero-dependency `WebSearchProvider` for the `ctx.web` seam. DSH's built-in
search provider (`deepseek-official`) executes every `web_search` as a billed
model request — and fails closed when no `DEEPSEEK_API_KEY` is configured. This
bundle registers a keyless provider that scrapes `html.duckduckgo.com`
in-process (POST form, `uddg=` redirect decoding, ad filtering, entity cleanup)
and pins the `web` row's `searchProvider` to it. No API key, no model tokens,
no browser.

## Install

From the command line (adds the package to the profile and registers the bundle):

```
dsh plugin add github:rochyroch/dsh-search-ddg
```

Then restart the harness. The bundle should appear under **Plugins** in
Settings — enable it if it is not already active.

Manual fallback: in your DSH profile directory (e.g. `~/.dsh/profiles/web`),
run `pnpm add github:rochyroch/dsh-search-ddg` and declare the package in your
profile `package.json` under `dsh.profile.bundles`.

## What it changes

The bundle patch (`cordis.patch.yml`) does two things:

1. Inserts the provider row (`web-search-ddg`), registering the `duckduckgo`
   provider with `ctx.web`.
2. Overrides the `web` seam row to `searchProvider: duckduckgo`, retaining the
   shipped `fetchProvider: http`.

> Patch rows replace the target row's entire config (no deep merge), so the
> `web` row restates every key it owns. The shipped `deepseek-official`
> provider stays registered — switching back is one config line
> (`searchProvider: deepseek-official`), no uninstall needed.

## Behavior & caveats

- Zero model tokens per search; zero runtime dependencies (Node built-ins only).
- A 200 response with no parseable results means a challenge page or a layout
  change — the provider throws `WEB_PROVIDER_ERROR` (never a fake empty
  success).
- Scraped HTML breaks if DuckDuckGo changes the `result__a`/`result__snippet`
  layout or starts serving challenge pages; search engines may also rate-limit
  aggressive automation from one IP. Errors name the cause; there is no silent
  degradation.
- Verified live on DSH 0.2.3-alpha.2 (2026-12-11): `web_search` returns real
  DuckDuckGo results with no API key.

## Compatibility

`engines.dsh: ^0.2.3-alpha.2` (the 0.2.x line), Node.js >= 18.

## License

MIT — see [LICENSE](LICENSE).