const WEEKLY_FORECAST_PATTERN =
  /\b(?:next\s+week|coming\s+week|week\s+ahead|this\s+week|(?:next\s+)?seven\s+days|(?:next\s+)?7\s+days|seven[- ]day|7[- ]day|weekly)\b/i;

/**
 * Returns true when a question explicitly requests a week-long forecast period.
 * Keep this shared between the browser intent router and the weather service.
 */
export function isWeeklyForecastRequest(question) {
  return WEEKLY_FORECAST_PATTERN.test(String(question || ""));
}
