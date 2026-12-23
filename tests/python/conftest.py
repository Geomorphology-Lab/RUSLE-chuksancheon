"""Tests use the synthetic settings, so they give the same result with and without private data."""
import os

from pipeline.common.config import CONFIG_DIR

os.environ["STUDY_CONFIG"] = str(CONFIG_DIR / "demo" / "study.json")
