# Build and test image for the Linux part of crates/ignis-capture and apps/desktop/src-tauri.
# Nothing here is installed on the host. The Windows and macOS targets carry only Rust's standard library: enough for `cargo check`,
# with no Microsoft or Apple SDK.
FROM rust:1.92-trixie

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      clang cmake espeak-ng libasound2-dev libclang-dev meson ninja-build pkg-config \
      strace \
      libayatana-appindicator3-dev librsvg2-dev libssl-dev libwebkit2gtk-4.1-dev libxdo-dev \
      dbus xauth xvfb \
 && rm -rf /var/lib/apt/lists/*

# Also installed above: the Linux prerequisites of Tauri 2, and a virtual display and session bus
# for the shell's start-up check.
# No system Abseil: webrtc-audio-processing-sys then builds the Abseil its meson wrap pins (checked
# by hash), which links; Debian's shared Abseil does not. llvm-tools: its build calls rust-objcopy.
RUN rustup component add clippy llvm-tools rustfmt \
 && rustup target add x86_64-pc-windows-msvc aarch64-apple-darwin
