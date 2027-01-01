# The browser stays out of the API image: only this container signs in to 1C.
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PLAYWRIGHT_BROWSERS_PATH=/opt/browsers

WORKDIR /workspace

# Playwright's bundled Node.js needs libatomic, which the slim image lacks.
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 \
    && python -m pip install --no-cache-dir playwright==1.66.1 \
    && playwright install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system yuksalish \
    && useradd --system --gid yuksalish --create-home yuksalish

COPY pyproject.toml README.md ./
COPY apps ./apps
COPY modules ./modules

RUN python -m pip install --no-cache-dir .

USER yuksalish

CMD ["python", "-m", "yuksalish_api.onec_reader"]
