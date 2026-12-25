# TrendLens web app

React + Vite site deployed to Cloudflare Pages. It reads the JSON in `public/data` (written by
`backend/scripts/export_static.py`), so it needs no server.

```bash
npm ci
npm run dev      # http://localhost:3004
npm run build    # output in dist/
```

See the [main README](../README.md) and [docs](../docs) for how the model and data are made.
