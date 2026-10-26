FROM public.ecr.aws/docker/library/node@sha256:156e9bc7a0a267cc6ca77b4283e32b123479342df684ce297455d7b95ff5a6b5
ARG EXPECTED_CONTEXT_SHA256
COPY . /build-context
RUN node /build-context/build-support.mjs verify-context "$EXPECTED_CONTEXT_SHA256" && node /build-context/build-support.mjs bootstrap-ca
RUN rm -f /etc/apt/sources.list /etc/apt/sources.list.d/*.sources /etc/apt/sources.list.d/*.list \
 && printf '%s\n' 'deb [signed-by=/usr/share/keyrings/debian-archive-keyring.gpg check-valid-until=no] https://snapshot.debian.org/archive/debian/20261015T000000Z bookworm main' > /etc/apt/sources.list
RUN apt-get -o APT::Update::Error-Mode=any -o Acquire::Retries=0 -o Acquire::https::Timeout=45 update \
 && apt-get --download-only --no-install-recommends -y install python3=3.11.2-1+b1 python3-minimal=3.11.2-1+b1 libpython3-stdlib=3.11.2-1+b1 python3.11=3.11.2-6+deb12u8 python3.11-minimal=3.11.2-6+deb12u8 libpython3.11-minimal=3.11.2-6+deb12u8 libpython3.11-stdlib=3.11.2-6+deb12u8 \
 && node /build-context/build-support.mjs verify-python \
 && apt-get --no-download --no-install-recommends -y install python3=3.11.2-1+b1 python3-minimal=3.11.2-1+b1 libpython3-stdlib=3.11.2-1+b1 python3.11=3.11.2-6+deb12u8 python3.11-minimal=3.11.2-6+deb12u8 libpython3.11-minimal=3.11.2-6+deb12u8 libpython3.11-stdlib=3.11.2-6+deb12u8 \
 && node /build-context/build-support.mjs install-age
COPY source /opt/candidate
# Install the verified compiled first-party packages normally. install-links
# produces physical public deliveries; exact local Config satisfies Upgrade.
RUN npm install --prefix /opt/candidate --offline --install-links --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund --no-save --package-lock=false /opt/candidate/packages/foundation-config /opt/candidate/packages/foundation-app-upgrade
RUN mkdir -p /opt/private-build-cache/debug /opt/private-build-cache/telemetry \
 && chmod 0700 /opt/private-build-cache \
 && touch /opt/private-build-cache/user.npmrc /opt/private-build-cache/global.npmrc \
 && NPM_CONFIG_CACHE=/opt/private-build-cache/debug NPM_CONFIG_USERCONFIG=/opt/private-build-cache/user.npmrc NPM_CONFIG_GLOBALCONFIG=/opt/private-build-cache/global.npmrc npm ci --prefix /opt/candidate/services/debug-api --omit=dev --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org \
 && NPM_CONFIG_CACHE=/opt/private-build-cache/telemetry NPM_CONFIG_USERCONFIG=/opt/private-build-cache/user.npmrc NPM_CONFIG_GLOBALCONFIG=/opt/private-build-cache/global.npmrc npm ci --prefix /opt/candidate/services/telemetry-api --omit=dev --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org \
 && node /build-context/build-support.mjs provenance
RUN mkdir -p /private/bin /private/work /private/tests-private /private/identities /private/evidence \
 && chown -R 10001:10001 /private \
 && chmod 0700 /private /private/bin /private/work /private/tests-private /private/identities /private/evidence \
 && chmod -R a-w /opt/candidate /opt/age
USER 10001:10001
ENV TMPDIR=/private/tests-private
ENTRYPOINT ["node", "/opt/candidate/packages/tooling/ops-age-backup.mjs"]
