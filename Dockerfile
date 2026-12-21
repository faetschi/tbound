# Pi + tbound in a Linux container, for running and testing from Windows (Docker Desktop).
# Nothing here is part of tbound itself: on a Linux or WSL2 machine you run `pi -e ./src/pi/extension.ts` directly.
ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE}
ARG PI_VERSION=1.4.0

# bubblewrap, socat and ripgrep are what sandbox-runtime needs on Linux. tmux drives Pi's screen in tests.
RUN apt-get update \
 && apt-get install -y --no-install-recommends bubblewrap socat ripgrep git ca-certificates python3 tmux \
 && rm -rf /var/lib/apt/lists/*

# Pi and its tools live under /usr/local, outside $HOME, so they still work with $HOME denied in the sandbox.
RUN npm install -g @earendil-works/pi-coding-agent@${PI_VERSION}

# tbound's dependencies are installed in the image. compose.yml mounts ./src over /opt/tbound/src,
# so code edits on the host show up without a rebuild.
WORKDIR /opt/tbound
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY src ./src
COPY presets ./presets
COPY seed ./seed
COPY scripts ./scripts
RUN chmod +x scripts/*.sh

# Pi's config folder must exist and belong to node, so the named volume mounted there is writable.
RUN mkdir -p /home/node/.pi && chown -R node:node /home/node/.pi

# Non-root: bubblewrap needs no extra capabilities this way.
# An empty /workspace gets the example project first (scripts/seed-playground.sh), then Pi starts.
USER node
WORKDIR /workspace
ENTRYPOINT ["/opt/tbound/scripts/docker-entrypoint.sh"]
CMD ["pi", "-e", "/opt/tbound/src/pi/extension.ts"]
