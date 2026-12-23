#!/usr/bin/env bash
# Rebuild public/data/demo from scratch through the same export and publish steps as real data.
set -euo pipefail
cd "$(dirname "$0")/../.."
rm -rf work/demo_source work/demo_staging
python -m pipeline.demo.generate_synthetic work/demo_source
python -m pipeline.export.build_web_data --source work/demo_source --out work/demo_staging
python -m pipeline.validation.publish work/demo_staging --target public/data/demo
