/**
 * Keyless DuckDuckGo-backed `WebSearchProvider` for the dsh web seam (`ctx.web`).
 * Zero runtime dependencies: it scrapes the POST-friendly `html.duckduckgo.com`
 * layout, decodes the `uddg=` redirect wrappers, and normalizes results into
 * `WebSearchResult` sources. A local `WebError` mirrors the seam's error shape
 * (`message`, machine-routable `code`, chained `cause`) so this bundle needs no
 * peer imports.
 *
 * @module dsh-search-ddg
 */

/** Provider id registered with the web seam; the `web` row pins this value. */
export const DDG_PROVIDER_ID = 'duckduckgo'

/** Search endpoint (POST form). The `html/` layout is the scrapeable one. */
const DDG_ENDPOINT = 'https://html.duckduckgo.com/html/'

/** Browser-like UA; the bare default fetch UA is more often challenged. */
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

/** Result count when the request carries no `maxResults`. */
const DEFAULT_MAX_RESULTS = 10

/** Seam-shaped error: stable `code` plus `cause` chaining. */
class WebError extends Error {
  constructor(message, code, options) {
    super(message, options)
    this.code = code
    this.name = new.target.name
  }
}

class DuckDuckGoSearchProvider {
  id = DDG_PROVIDER_ID

  /** Keyless provider: always usable. */
  available() {
    return true
  }

  async search(request, signal) {
    const wanted = request.maxResults ?? DEFAULT_MAX_RESULTS
    let response
    try {
      response = await fetch(DDG_ENDPOINT, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'accept': 'text/html,application/xhtml+xml',
          'accept-language': 'en',
          'user-agent': USER_AGENT,
        },
        body: new URLSearchParams({ q: request.query, klali: 'wt-wt' }).toString(),
        ...(signal !== undefined ? { signal } : {}),
      })
    } catch (error) {
      if (isAbortError(error)) throw new WebError('DuckDuckGo search aborted', 'WEB_ABORTED', { cause: error })
      throw new WebError(`DuckDuckGo search request failed: ${String(error)}`, 'WEB_PROVIDER_ERROR', { cause: error })
    }

    if (!response.ok) {
      throw new WebError(`DuckDuckGo returned HTTP ${response.status}`, 'WEB_PROVIDER_ERROR')
    }

    let body
    try {
      body = await response.text()
    } catch (error) {
      if (isAbortError(error)) throw new WebError('DuckDuckGo search aborted', 'WEB_ABORTED', { cause: error })
      throw new WebError(`DuckDuckGo response body failed: ${String(error)}`, 'WEB_PROVIDER_ERROR', { cause: error })
    }

    const sources = parseDuckDuckGoHtml(body).slice(0, wanted)
    if (sources.length === 0) {
      // A 200 with zero organic results means a challenge page or a layout
      // change; an empty success would silently starve the caller.
      throw new WebError('DuckDuckGo returned no parseable results (possibly rate-limited or layout changed)', 'WEB_PROVIDER_ERROR')
    }
    // The seam enforces the final maxResults cap; report truncation as false.
    return { sources, truncated: false }
  }
}

/**
 * Parse the `html.duckduckgo.com` result list into normalized sources.
 * Pure (no network) so it can be unit-tested against saved fixtures.
 *
 * @param {string} html - the response body.
 * @returns {{ url: string, title?: string, snippet?: string }[]}
 */
export function parseDuckDuckGoHtml(html) {
  const sources = []
  const seen = new Set()
  // Slice the document at every organic title anchor; each slice up to the
  // next anchor contains that result's snippet block. Ads carry an extra
  // `result--ad` class on the anchor and are skipped.
  const anchorRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*>/g
  const starts = [...html.matchAll(anchorRe)]
  for (let i = 0; i < starts.length; i++) {
    const open = starts[i][0]
    if (/result--ad/.test(open)) continue
    const tagEnd = starts[i].index + open.length
    const sliceEnd = i + 1 < starts.length ? starts[i + 1].index : html.length
    const block = html.slice(tagEnd, sliceEnd)

    const href = open.match(/href="([^"]*)"/)?.[1]
    const url = resolveResultUrl(href)
    if (url === undefined) continue

    // Title text is between the anchor open tag and its close.
    const titleClose = block.indexOf('</a>')
    const title = cleanText(titleClose >= 0 ? block.slice(0, titleClose) : '')
    const snippet = cleanText(block.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:div|a|span)>/)?.[1] ?? '')

    if (seen.has(url)) continue
    seen.add(url)
    sources.push({
      url,
      ...(title.length > 0 ? { title } : {}),
      ...(snippet.length > 0 ? { snippet } : {}),
    })
  }
  return sources
}

/**
 * Map an anchor href to a real destination URL: decode the `uddg=` redirect
 * wrapper (and the protocol-relative `//` prefix DuckDuckGo sometimes uses),
 * accept only http(s) results, and normalize percent encoding.
 */
function resolveResultUrl(href) {
  if (href === undefined || href.length === 0) return undefined
  let target = href
  const uddg = target.match(/[?&]uddg=([^&]+)/)?.[1]
  if (uddg !== undefined) {
    try {
      target = decodeURIComponent(uddg)
    } catch {
      return undefined
    }
  }
  if (target.startsWith('//')) target = `https:${target}`
  let url
  try {
    url = new URL(target, DDG_ENDPOINT)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  return url.href
}

/** Strip tags, decode common HTML entities, and collapse whitespace. */
function cleanText(fragment) {
  if (fragment.length === 0) return ''
  const withoutTags = fragment.replace(/<[^>]*>/g, '')
  const decoded = withoutTags
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
  return decoded.replace(/\s+/g, ' ').trim()
}

/** True for a fetch/AbortSignal abort. */
function isAbortError(error) {
  return error instanceof Error && error.name === 'AbortError'
}

export { DuckDuckGoSearchProvider }

/** Register the keyless DuckDuckGo provider with `ctx.web`. */
export const name = 'web-search-ddg'

export const inject = ['web']

export function apply(ctx) {
  ctx.web.registerSearchProvider(new DuckDuckGoSearchProvider())
}
