export function applyBraveSearchSettings(url, settings) {
  if (["off", "moderate", "strict"].includes(settings.safeSearch)) {
    url.searchParams.set("safesearch", settings.safeSearch);
  }
  if (settings.language === "en") {
    url.searchParams.set("search_lang", "en");
    url.searchParams.delete("country");
  } else {
    url.searchParams.delete("search_lang");
    url.searchParams.set("country", "ID");
  }
}
