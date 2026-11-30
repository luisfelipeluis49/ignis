# Study: the language of `ignis-roomd` (D-028)

Date: 2026-11-26. For Luís to decide before M7 device code. Nothing was run on a Raspberry Pi or on the microphone array: every statement about the device comes from documents or from reading this repository. **[V]** means read in an official source or in the code, **[S]** a vendor claim, **unverified** means not checked or the sources do not settle it.

**Verdict:** Rust on the device, Python only to train the wake phrase, if a short spike passes. Details at the end.

## Comparison

| Need | Rust | Python | C/C++ | TypeScript (Bun) |
|---|---|---|---|---|
| Wake phrase on device | Community or third-party crates; custom model not proven | openWakeWord and LiveKit have Python runtimes; install problem below | Community openWakeWord port ("basic functionality") [V]; Porcupine C (commercial) | LiveKit has a JS package for Node [V]; on Bun unverified |
| XVF3800 control and DoA | USB control transfers with `nusb` [V]; we write the command table | Vendor's own script (`pyusb`) [V] | Vendor host tool and XMOS binaries [V] | `usb` package; loading under Bun unverified |
| Silero VAD | Already in our code | Official examples | Official examples | `onnxruntime-node`, tried on x86 only |
| Opus and socket | **Reuse** `ignis-capture` | Rewrite; `opuslib` last released 2018 [V] | Rewrite | Rewrite for the device |
| Contract types | Already generated | None; a new generator or hand copies (rule 17.3) | None | Already generated |
| GPIO (button, mute sense) | `gpiocdev` [V]; `rppal` is archived | libgpiod bindings (unverified) | libgpiod (unverified) | unverified |
| Updates, watchdog | Same | Same | Same | Same |
| Memory and CPU | Not measured | Not measured | Not measured | Not measured |
| Memory safety | Yes | Yes | No, on a leased, networked box with microphones | Yes |

## Findings

### Wake phrase ("Hey Ignis", "Oi Ignis")

- **We must train our own model in every option.** openWakeWord's code is Apache-2.0, its included models are CC BY-NC-SA 4.0 (non-commercial) and it supports English only [V] ([openWakeWord](https://github.com/dscripka/openWakeWord)). Commercial use of its shared feature models needs a licence check.
- **pt-BR is untested.** openWakeWord trains on Piper speech with no language setting [V] ([train.py](https://raw.githubusercontent.com/dscripka/openWakeWord/main/openwakeword/train.py)). Piper has four pt-BR voices [V] ([voices](https://huggingface.co/rhasspy/piper-voices/tree/main/pt/pt_BR); licences unchecked), but the generator's special mode is English-only [V] ([generator](https://github.com/rhasspy/piper-sample-generator)).
- **Python install problem.** openWakeWord 0.6.0 (February 2024) requires `tflite-runtime` on Linux [V] ([PyPI](https://pypi.org/pypi/openwakeword/json)), whose aarch64 wheels stop at Python 3.11 [V] ([PyPI](https://pypi.org/pypi/tflite-runtime/json)). Raspberry Pi OS is Debian 13 [V] ([Raspberry Pi](https://www.raspberrypi.com/software/operating-systems/)) with Python 3.13 [V] ([Debian](https://packages.debian.org/trixie/python3)). A plain install should fail (not tried); ONNX only, or Python 3.11, may work around it.
- **livekit-wakeword** (code Apache-2.0, model licence not stated) trains other languages, needs a GPU or Apple silicon and LiveKit Cloud speech synthesis, a new vendor [V] ([repository](https://github.com/livekit/livekit-wakeword)). Its [docs](https://docs.livekit.io/agents/multimodality/audio/wakeword/) describe an inference-only Rust crate and openWakeWord-compatible exports; its README calls the openWakeWord-based version deprecated and incompatible with the new clients. **These conflict**; which one crate 0.1.3 follows is unverified. The crate also enables `ort`'s `alternative-backend` [V] ([dependencies](https://crates.io/api/v1/crates/livekit-wakeword/0.1.3/dependencies)), which may disturb our Silero VAD (unverified).
- **Other routes:** [`oww-rs`](https://docs.rs/crate/oww-rs) (not examined); running the ONNX graphs ourselves on the `ort` we ship; [microWakeWord](https://github.com/OHF-Voice/micro-wake-word) is for microcontrollers (not preferred). **Porcupine** supports Portuguese [V] ([docs](https://picovoice.ai/docs/porcupine/)), is commercial (price not found), and all versions of its Rust crate are yanked [V] ([crates.io](https://crates.io/api/v1/crates/pv_porcupine)).

### The microphone array (XVF3800)

- Control is by USB vendor control transfers. The vendor's Python script exposes `DOA_VALUE` (angle and a speech flag), LED, mute and GPIO parameters [V] ([xvf_host.py](https://raw.githubusercontent.com/respeaker/reSpeaker_XVF3800_USB_4MIC_ARRAY/master/python_control/xvf_host.py), [Seeed wiki](https://wiki.seeedstudio.com/respeaker_xvf3800_python_sdk/)). XMOS ships host-tool binaries for Raspberry Pi OS [V] ([XMOS](https://www.xmos.com/documentation/XM-014888-PC/html/modules/fwk_xvf/doc/user_guide/03_using_the_host_application.html)). A Rust service would send the same transfers; it is a small table, but ours to maintain.
- Our `doa` message requires `energy`; `DOA_VALUE` does not give it. We would compute it from the audio or find another parameter (unverified).

### What `apps/desktop/crates/capture` gives us

Reusable: Silero VAD with gating and pre-roll, Opus encoding, reconnect, the socket whose types cannot send audio before the server answers `active` (supports 10.6), and the contracts crate, which already has `FrameSource::Room = 0x03`. Silero VAD is MIT and has Rust, C++ and Python examples; "under 1 ms per chunk" is [S] on unstated hardware ([Silero](https://github.com/snakers4/silero-vad)).

Needs work, from reading the code:

- `MicSource` takes the default device and **averages all channels**. The array's channels differ, so a `RoomSource` must pick the device and the processed channel.
- The pipeline and sequence counters handle only `mic` and `system`.
- WebRTC echo cancellation is not needed (the array does it): build without the `aec` feature.
- The crate has only been built and tested on x86_64 Linux, never aarch64. An aarch64 ONNX Runtime download is listed for `ort-sys` rc.12 [V] ([list](https://docs.rs/crate/ort-sys/2.0.0-rc.12/source/build/download/dist.txt)); we pin rc.15, and its required glibc is unverified.
- The wake phrase must listen locally **before** a session exists. Today devices open only at `start`, so a listening state that cannot reach the socket is new code.

**Ownership (section 12).** `device/roomd` depending on `apps/desktop/crates` crosses top-level owners; moving the shared code into its own crate means changing the desktop owner's directory.

**Contracts task for M7** (needed in every option; nothing was changed): `AudioSource` is `mic | system`, while D-025 names the source `room`. `doa` already exists. Device token sign-in (D-026) is also new.

### LED ring, mute, button, updates, watchdog

- Updates and watchdog **do not depend on the language**. [RAUC](https://rauc.readthedocs.io/en/latest/basic.html) requires signed bundles [V]; the Pi firmware offers A/B boot with `tryboot` and a hardware watchdog (`kernel_watchdog_timeout`, plus systemd `RuntimeWatchdogSec`) [V] ([config.txt](https://www.raspberrypi.com/documentation/computers/config_txt.html)). The service only sends `WATCHDOG=1` as one datagram [V] ([sd_notify](https://www.freedesktop.org/software/systemd/man/latest/sd_notify.html)). RAUC on a CM5 is unverified here. TUF libraries exist in Rust ([tough](https://github.com/awslabs/tough)) and Python ([python-tuf](https://github.com/theupdateframework/python-tuf)) if we want them.
- An LED ring wired to the Pi is the awkward case in any language: WS2812 through the CM5's I/O chip is community work, marked experimental by [rpi_ws281x](https://github.com/jgarff/rpi_ws281x/wiki/Raspberry-Pi-5-Support).

### Team skills (5.10)

There is no hardware engineer; M7 needs a hire or contractor. 10.1 already accepts Rust in the desktop core ("needing some Rust"), and since D-133 the technology role in 5.10 is open. Nothing records who actually writes Rust.

## Hardware questions found on the way (for Luís; not decided here)

These affect 8.3 and 10.6 whatever the language.

1. **Speaker.** The array's echo canceller needs the played audio as its reference on the left channel of its USB input ([XMOS user guide](https://www.xmos.com/documentation/XM-014888-PC/pdf/xvf3800_user_guide_v3.2.1.pdf), read through search excerpts). Does the separate I2S amplifier in 10.6 stay, given that? It would need the same audio sent to the array too, with the delay tuned (untested).
2. **Ring.** The reSpeaker board has 12 LEDs driven by the XVF3800 [V] ([wiki](https://wiki.seeedstudio.com/respeaker_xvf3800_introduction/)); 10.6 says 24.
3. **Mute.** The board's mute button works through firmware and GPIO; the page does not say it cuts power. 8.3 requires cutting power to the array. If a switch does that, the USB device disappears and its LEDs go dark, so the amber "muted" ring cannot be on the array, and the Pi needs a separate sense line to tell mute from a fault.

## Options

1. **Rust service, Python only for training.** One process, most reuse.
2. **Rust service plus a Python wake-word process** on the device, fed 16 kHz audio over a local socket. The fallback if no Rust runtime loads our model. The Python process has no network access. Costs two runtimes to update and watch.
3. **Python service calling the Rust library** (through new bindings). Keeps the socket rules, but adds a binding layer for little gain.
4. **All Python.** Fastest first demo with vendor scripts; rewrites the socket, Opus, privacy rules and contract types.
5. **TypeScript.** 10.1 prefers it for shared contracts, but the Rust crate already shares them. Native USB, GPIO, Opus and ONNX on Bun/aarch64 are all open.
6. **C/C++.** No advantage found beyond the vendor's host tool; most rewriting and the highest memory-safety risk.

## Recommendation

**Write `ignis-roomd` in Rust. Use Python only offline, to train the wake-phrase model.** The parts that are hard and privacy-critical (Opus, voice detection, the socket that cannot send early, contract types) already exist in Rust here. Training needs Python in any case but does not run on the device. The weakest part is wake-phrase inference in Rust.

For 20.2: #18 becomes "Python in `bench/` and tooling, not on the device". Rust departs from 10.1's "TypeScript preferred", so it needs a `docs/DECISIONS.md` entry and an update to 10.1.

**Spike first**, on a real CM5 with the array, with pass limits for (c) and (e) agreed beforehand: (0) check that "Ignis" survives speech recognition in both languages (20.2 #19) before fixing the phrase; (a) build `ignis-capture` for aarch64 and run Silero and Opus; (b) train "Hey Ignis"/"Oi Ignis", run it in Rust and compare scores with Python on the same recordings; (c) count false accepts per hour and misses in a real room, both languages; (d) read DoA and set an LED over USB; (e) record memory and CPU with everything running.

**What would change it:**

- (b) fails: option 2.
- (a) fails on `ort`, even building ONNX Runtime ourselves: reconsider option 4.
- Only Porcupine is accurate enough: call its C library from Rust, or option 2.
- No one will maintain Rust, or the M7 hire works in Python: option 4.
