const WEEKLY_FORECAST_PATTERN =
  /\b(?:next\s+week|coming\s+week|week\s+ahead|this\s+week|(?:next\s+)?seven\s+days|(?:next\s+)?7\s+days|seven[- ]day|7[- ]day|weekly)\b/i;

/**
 * Returns true when a question explicitly requests a week-long forecast period.
 * Keep this shared between the browser intent router and the weather service.
 */
export function isWeeklyForecastRequest(question) {
  const value = String(question || "");
  if (/\b(calendar|appointment|appointments|booking|bookings|events|tasks|schedule|scheduled)\b/i.test(value)) {
    return false;
  }
  return WEEKLY_FORECAST_PATTERN.test(value);
}

/**
 * Remove a forecast-period phrase accidentally captured as part of a place.
 * Examples:
 * "the next week in Brisbane" -> "Brisbane"
 * "Brisbane for the next seven days" -> "Brisbane"
 */
export function cleanWeatherLocationCandidate(value) {
  const period =
    "(?:(?:the\\s+)?(?:next|coming|this)\\s+week|(?:the\\s+)?week\\s+ahead|(?:the\\s+)?(?:next\\s+)?(?:seven|7)\\s+days|(?:seven|7)[- ]day|weekly)";

  return String(value || "")
    .trim()
    .replace(new RegExp("^" + period + "(?:\\s+(?:weather|forecast))?\\s+(?:in|for|at)\\s+", "i"), "")
    .replace(new RegExp("^" + period + "(?:\\s+(?:weather|forecast))?$", "i"), "")
    .replace(new RegExp("\\s+(?:for\\s+)?" + period + "$", "i"), "")
    .trim();
}