# Deliberately vulnerable example. Nobody builds this image.
FROM node:26
# expect-next: docker-secret-in-image
ENV DB_PASSWORD=example-only
ENV NODE_ENV=production
ARG API_TOKEN
# expect-next: docker-download-and-run
RUN curl -fsSL https://example.com/install.sh | bash
# expect-next: docker-download-and-run
RUN apt-get update && \
    wget -qO- https://example.com/setup.sh | \
    sh
# expect-next: docker-runs-as-root
CMD ["node", "server.js"]
