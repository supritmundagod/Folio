FROM node:24-slim AS ui
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json vite.config.mjs ./
COPY frontend/src frontend/src
RUN npm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    RAG_INDEX=/srv/index RAG_DATASET=/srv/library HF_HOME=/srv/models
WORKDIR /srv/backend
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 reader \
    && mkdir -p /srv/index /srv/library /srv/models /srv/state \
    && chown -R reader:reader /srv
COPY backend/requirements.txt .
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.13.0 \
    && pip install --no-cache-dir -r requirements.txt gunicorn==23.0.0 \
    && pip check
USER reader
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('all-MiniLM-L6-v2')"
COPY backend/*.py ./
COPY frontend/ /srv/frontend/
COPY --from=ui /src/frontend/static/build/ /srv/frontend/static/build/
ENV HF_HUB_OFFLINE=1 ANONYMIZED_TELEMETRY=False
EXPOSE 5000
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "1", "--threads", "4", "--timeout", "180", "app:create_app()"]
