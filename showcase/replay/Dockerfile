FROM gcr.io/distroless/nodejs22-debian12:nonroot
WORKDIR /app
COPY package.json server.js ./
COPY fixtures ./fixtures
ENV REPLAY_HOST=0.0.0.0 REPLAY_LATENCY=off
CMD ["server.js"]
