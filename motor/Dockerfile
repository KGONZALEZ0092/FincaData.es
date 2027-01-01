FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY fincadata_motor ./fincadata_motor
RUN useradd -r motor && chown -R motor /app
USER motor
CMD ["uvicorn", "fincadata_motor.api.main:app", "--host", "0.0.0.0", "--port", "8080", "--proxy-headers"]
