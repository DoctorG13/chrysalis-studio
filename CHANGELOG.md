# Unreleased — BizziBuddi seven-day weather forecast regression

### Fixed
- Recognise natural weekly forecast requests including “next week”, “week ahead”, “this week”, “seven days”, “7 days”, and weekly/7-day phrasing.
- Keep weekly forecast intent when the user follows up with a short period-only question during an existing weather conversation.
- Use one shared weekly-intent matcher in the Buddi request router and Donna weather service so both sides agree when to return the seven-day forecast.
- Preserve concise current-weather answers and focused single-day/weekend responses when a weekly forecast is not requested.

### Testing
- Added the test:bizzibuddi-weather script to cover weekly wording variants, negative cases, and frontend/server integration contracts.
- Open-Meteo continues to request seven forecast days.

# Unreleased — BizziBuddi seven-day weather forecast regression

### Fixed
- Recognise natural weekly forecast requests including “next week”, “week ahead”, “this week”, “seven days”, “7 days”, and weekly/7-day phrasing.
- Keep weekly forecast intent when the user follows up with a short period-only question during an existing weather conversation.
- Use one shared weekly-intent matcher in the Buddi request router and Donna weather service so both sides agree when to return the seven-day forecast.
- Preserve concise current-weather answers and focused single-day/weekend responses when a weekly forecast is not requested.

### Testing
- Added the test:bizzibuddi-weather script to cover weekly wording variants, negative cases, and frontend/server integration contracts.
- Open-Meteo continues to request seven forecast days.

