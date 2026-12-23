# Close/Forecast (web)

Static React site. `public/data/` holds one JSON file per company with its last 180 closes and a 60-day forecast, generated once from `backend/models` with the same recursive loop as `backend/app/service.py`. No server or keys are needed.

```bash
npm install && npm run build
npx wrangler pages deploy dist --project-name saad-stock-forecast
```
