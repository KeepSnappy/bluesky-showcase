FROM gcr.io/distroless/nodejs22-debian12:nonroot
WORKDIR /app
COPY package.json server.js seed.js ./
COPY images ./images
ENV MOCK_HOST=0.0.0.0
CMD ["server.js"]
