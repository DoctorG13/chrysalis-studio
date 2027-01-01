import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { cleanWeatherLocationCandidate, isWeeklyForecastRequest } from "../shared/bizzibuddiWeather.js";

const weeklyExamples = [
  "Show me the next seven days weather forecast",
  "What's the weather for the next 7 days in Brisbane?",
  "Give me the seven-day forecast",
  "Can I get a 7 day forecast?",
  "What's the weather like next week?",
  "Show me the week ahead",
  "What's coming week weather look like?",
  "What's the forecast for this week?",
  "Give me a weekly weather forecast",
  "How's the weather over the next seven days?"
];

for (const question of weeklyExamples) {
  test("recognises weekly forecast: " + question, () => {
    assert.equal(isWeeklyForecastRequest(question), true);
  });
}

const nonWeeklyExamples = [
  "What's the weather in Brisbane today?",
  "Will it rain tomorrow?",
  "How warm will it be on Saturday?",
  "What's the weather this weekend?",
  "What time is it in London?",
  "Show me the next seven days of appointments"
];

for (const question of nonWeeklyExamples) {
  test("does not treat a short-range or unrelated request as weekly: " + question, () => {
    assert.equal(isWeeklyForecastRequest(question), false);
  });
}

test("frontend and server both use the shared weekly-intent matcher", () => {
  const frontend = fs.readFileSync(
    new URL("../src/components/common/BizziBuddiAccountBuddi.jsx", import.meta.url),
    "utf8"
  );
  const server = fs.readFileSync(
    new URL("../server/donna-server.js", import.meta.url),
    "utf8"
  );

  assert.match(frontend, /isWeeklyForecastRequest\(normalisedValue\)/);
  assert.match(server, /isWeeklyForecastRequest\(question\)/);
  assert.match(server, /forecast_days:\s*"7"/);
});

test("removes forecast-period wording from extracted location candidates", () => {
  assert.equal(cleanWeatherLocationCandidate("the next week in Brisbane"), "Brisbane");
  assert.equal(cleanWeatherLocationCandidate("next 7 days in Sydney"), "Sydney");
  assert.equal(cleanWeatherLocationCandidate("Brisbane for the week ahead"), "Brisbane");
  assert.equal(cleanWeatherLocationCandidate("Brisbane for the next seven days"), "Brisbane");
  assert.equal(cleanWeatherLocationCandidate("Brisbane for next seven days"), "Brisbane");
  assert.equal(cleanWeatherLocationCandidate("Brisbane for the next 7 days"), "Brisbane");
  assert.equal(cleanWeatherLocationCandidate("the next week"), "");
});
