#!/bin/sh
# dbt를 이 폴더의 .venv에 설치한다. 처음 한 번만 돌린다.
cd "$(dirname "$0")" && uv venv --quiet --python 3.13 .venv && uv pip install --quiet --python .venv/bin/python -r requirements.txt && npm install --no-audit --no-fund
