# Build and test image for the Linux part of apps/desktop/crates. Nothing here is installed on the
# host. The Windows and macOS targets carry only Rust's standard library: enough for `cargo check`,
# with no Microsoft or Apple SDK.
FROM rust:1.92-trixie

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      clang cmake espeak-ng libasound2-dev libclang-dev meson ninja-build pkg-config \
      strace \
 && rm -rf /var/lib/apt/lists/*

# No system Abseil: webrtc-audio-processing-sys then builds the Abseil its meson wrap pins (checked
# by hash), which links; Debian's shared Abseil does not. llvm-tools: its build calls rust-objcopy.
RUN rustup component add clippy llvm-tools rustfmt \
 && rustup target add x86_64-pc-windows-msvc aarch64-apple-darwin
