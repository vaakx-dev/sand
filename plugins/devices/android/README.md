Android lets your agents build, install, stream, and drive Android apps on local emulators and USB or wireless devices.

![Live Android emulator stream with accessibility ref overlay, build status, hardware keys, and Logcat crash card in the side panel](media/panel.png)

## What it adds

- **Devices and emulators**: Check your Android SDK setup, list connected devices and AVDs, boot or stop emulators, connect wireless ADB, and save or load emulator snapshots.
- **Live screen stream**: View and control running devices with a live H.264 stream (scrcpy) and an automatic HTTP frame fallback.
- **Gradle builds**: Run builds, tests, and `install_run` with structured `file:line:col` compiler diagnostics and automatic crash collection.
- **Semantic UI driving**: Inspect screens as `@eN` elements, tap, type, scroll until matching text appears, wait for UI states, and capture annotated screenshots.
- **App controls and logcat**: Install APKs, launch or stop apps, open deep links, manage permissions, toggle device settings, and inspect filtered logcat or crash stacks.

## Good for

- "Boot the Pixel 8 AVD, build and install the debug APK, and verify the sign-in flow."
- "Check why the settings screen crashes on launch and show the stack trace."
- "Open the deep link `example://orders/42` and capture a screenshot in dark mode."

## Prerequisites

- **Android SDK and ADB**: Install Android Studio or the Android command-line tools so `adb` is available on your machine.
- **Emulator (optional)**: Needed only for virtual devices. Hardware acceleration is recommended: WHPX or AEHD on Windows, KVM on Linux, or Hypervisor.framework on macOS.

## Configuration

sand detects standard Android SDK paths automatically. To override them, add a `[plugins.android]` section to `sand.toml`:

```toml
[plugins.android]
sdk_root = "/path/to/Android/Sdk"
adb = "/path/to/platform-tools/adb"
emulator = "/path/to/emulator/emulator"
avdmanager = "/path/to/cmdline-tools/latest/bin/avdmanager"
scrcpy_server = "/path/to/scrcpy-server"
```
