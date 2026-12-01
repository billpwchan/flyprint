import { LOCALES, localeAddress, siteOrigin } from "../lib/request";

// Each page in each language, every entry naming all of its versions; the bare
// address is the x-default that follows the reader's browser.
export async function GET() {
  const origin = await siteOrigin();
  const pages = ["/", "/signup", "/privacy", "/terms"];
  const entry = (path: string, loc: string) => {
    const links = [...LOCALES.map((locale) => [locale, localeAddress(origin, path, locale)]), ["x-default", localeAddress(origin, path)]]
      .map(([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${href}"/>`).join("\n");
    return `  <url>\n    <loc>${loc}</loc>\n${links}\n  </url>`;
  };
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages.flatMap((path) => [localeAddress(origin, path), ...LOCALES.map((locale) => localeAddress(origin, path, locale))].map((loc) => entry(path, loc))).join("\n")}
</urlset>
`;
  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=86400" } });
}
