FROM mn-fc-workspace-release:0.3.6.8 AS webp-tools
USER root
WORKDIR /tmp/webp
COPY tools/mnw-webp-encode.c .
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc libc6-dev libwebp-dev \
    && gcc -Wall -Wextra -Werror -O2 -fstack-protector-strong -D_FORTIFY_SOURCE=2 -fPIE -pie \
       -Wl,-z,relro,-z,now -o /tmp/mnw-webp-encode mnw-webp-encode.c -lwebp

FROM mn-fc-workspace-release:0.3.6.8
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends libwebp7 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=webp-tools /tmp/mnw-webp-encode /usr/local/bin/mnw-webp-encode
ENV IMAGE_WEBP_ENCODER=/usr/local/bin/mnw-webp-encode
RUN mnw-webp-encode --version
RUN test -d /app/migrations && rm -r /app/migrations
COPY --chown=1000:1000 overlay/ /app/
USER 1000:1000
