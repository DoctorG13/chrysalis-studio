const WEEKLY_FORECAST_PATTERN =
  /\b(?:next\s+week|coming\s+week|week\s+ahead|this\s+week|(?:next\s+)?seven\s+days|(?:next\s+)?7\s+days|seven[- ]day|7[- ]day|weekly)\b/i;

/**
 * Returns true when a question explicitly requests a week-long forecast period.
 * Keep this shared between the browser intent router and the weather service.
 */
export function isWeeklyForecastRequest(question) {
  return WEEKLY_FORECAST_PATTERN.test(String(question || ""));
}

/**
 * Remove a forecast-period phrase accidentally captured as part of a place.
 * Examples: "the next week in Brisbane" -> "Brisbane".
 */
export function cleanWeatherLocationCandidate(value) {
  return String(value || "")
    .trim()
    .replace(/^(?:(?:the\\s+)?(?:next|coming|this)\\s+week|(?:next\\s+)?(?:seven|7)\\s+days|(?:seven|7)[- ]day|weekly)(?:\\s+(?:weather|forecast))?\\s+(?:in|for|at)\\s+/i, "")
    .replace(/^(?:(?:the\\s+)?(?:next|coming|this)\\s+week|(?:next\\s+)?(?:seven|7)\\s+days|(?:seven|7)[- ]day|weekly)(?:\\s+(?:weather|forecast))?$/i, "")
    .replace(/\\s+(?:for\\s+)?(?:(?:the\\s+)?(?:next|coming|this)\\s+week|(?:next\\s+)?(?:seven|7)\\s+days|(?:seven|7)[- ]day|weekly)$/i, "")
    .trim();
}
