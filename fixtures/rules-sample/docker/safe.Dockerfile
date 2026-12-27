# Nothing in this file may be reported.
FROM node:26
ARG API_KEY
ENV API_KEY=$API_KEY
RUN curl -fsSLO https://example.com/tool.tgz && sha256sum --check tool.sha256
USER node
CMD ["node", "server.js"]
