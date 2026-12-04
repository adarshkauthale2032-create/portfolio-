FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY ai-backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY ai-backend/ ./ai-backend/
# Ingestion reads the site's own data files.
COPY src/data/ ./src/data/
COPY Asset/cv/ ./Asset/cv/
WORKDIR /srv/ai-backend
RUN useradd -r -u 10001 app && chown -R app /srv
USER app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
