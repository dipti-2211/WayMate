FROM node:26.15.1-bookworm-slim
WORKDIR /app
COPY api/package*.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit
COPY api/src ./src
COPY demo /demo
COPY evidence/saltlake/conditions.preview.json /evidence/saltlake/
COPY evidence/kolkata/reports.v4.json /evidence/kolkata/
COPY evidence/kolkata/environment/walking.v1.json /evidence/kolkata/environment/
RUN mkdir -p /data /backups && chown node:node /data /backups
COPY n8n/risk_engine.js /n8n/risk_engine.js
ENV PORT=8787 HOST=0.0.0.0 DATABASE_PATH=/data/sheshield.sqlite DEMO_PATH=/demo/kolkata_scenario.json
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "src/server.js"]
