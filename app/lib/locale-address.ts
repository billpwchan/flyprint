import type { Locale } from "./i18n";

// A language named in the address (?hl=en), so each language has a page of
// its own for search engines, which send no language and no cookie.
export function localeParam(value: string | null | undefined): Locale | null {
  const tag = value?.trim().toLowerCase();
  if (!tag) return null;
  if (tag === "en" || tag.startsWith("en-")) return "en";
  if (/^zh-(hant|hk|tw|mo)$/.test(tag)) return "zh-Hant";
  if (tag === "zh" || /^zh-(hans|cn|sg)$/.test(tag)) return "zh-Hans";
  return null;
}

// Set by proxy.ts from ?hl= for this request only.
export const LOCALE_HEADER = "x-flyprint-locale";
export const PATH_HEADER = "x-flyprint-path";

// This page in each language, for <link rel="alternate" hreflang> and the sitemap.
// The bare address keeps choosing by cookie and browser language (x-default).
export const LOCALES: Locale[] = ["zh-Hans", "zh-Hant", "en"];
export const localeAddress = (origin: string, path: string, locale?: Locale) => `${origin}${path}${locale ? `?hl=${locale}` : ""}`;
