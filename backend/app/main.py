"""TrendLens API: 60-day price ranges for US-listed companies."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .config import settings
from .forecaster import Forecaster
from .router import router

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.forecaster = Forecaster(settings.models_dir, settings.data_dir)
    logging.getLogger(__name__).info("Loaded %d companies", len(app.state.forecaster.companies))
    yield


app = FastAPI(title="TrendLens API", version="4.0.0", description="Daily US stock prices with a screener, indicators and 60-day price ranges.", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.allowed_origins, allow_methods=["GET"], allow_headers=["Content-Type"])
app.include_router(router)


@app.get("/health", tags=["Health"])
def health() -> dict:
    fc = getattr(app.state, "forecaster", None)
    return {"status": "ok", "model_loaded": fc is not None, "companies": len(fc.companies) if fc else 0}


if settings.frontend_dist.is_dir():
    app.mount("/", StaticFiles(directory=settings.frontend_dist, html=True), name="frontend")
