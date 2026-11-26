# Build and test image of device/roomd. Debian 13, as Raspberry Pi OS: nothing on the host.
FROM rust:1.92-trixie

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      clang cmake libasound2-dev pkg-config strace systemd \
 && rm -rf /var/lib/apt/lists/* \
 && rustup component add clippy rustfmt
