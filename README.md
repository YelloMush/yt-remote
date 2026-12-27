<div align="center">

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/hero-light.png">
  <img src="docs/readme/hero-light.png" alt="Stay in bed! Run YouTube. A hand in pyjamas holds a phone running YT Remote, with a sleepy moon and play button beside it" width="100%">
</picture>
</p>

<a href="https://github.com/YelloMush/yt-remote/releases/latest"><img src="https://img.shields.io/github/v/release/YelloMush/yt-remote?label=release&style=flat-square&labelColor=17151F&color=FFC4BA" alt="Latest release"></a>
<img src="https://img.shields.io/badge/Android-8.0%2B-BFE6D6?style=flat-square&labelColor=17151F&logo=android&logoColor=white" alt="Android 8.0+">
<img src="https://img.shields.io/badge/laptop-Windows-BCD2F5?style=flat-square&labelColor=17151F" alt="Laptop: Windows">
<img src="https://img.shields.io/badge/ads-none-F5BCD9?style=flat-square&labelColor=17151F" alt="No ads">
<a href="https://github.com/YelloMush/yt-remote/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/YelloMush/yt-remote/ci.yml?branch=main&label=tests&style=flat-square&labelColor=17151F&color=BFE6D6" alt="Tests"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-C9C2FA?style=flat-square&labelColor=17151F" alt="MIT license"></a>
<img src="https://img.shields.io/badge/made%20with-Kotlin%20%2B%20Node-FAD2B1?style=flat-square&labelColor=17151F&logo=kotlin&logoColor=white" alt="Kotlin and Node.js">

<br><br>

<a href="https://github.com/YelloMush/yt-remote/releases/latest"><img src="https://img.shields.io/badge/Download%20the%20APK-17151F?style=for-the-badge&logo=android&logoColor=white" alt="Download the Android APK" height="40"></a>

[See it in action](#see-it-in-action) · [Features](#features) · [Screenshots](#screenshots) · [Get the app](#get-the-app) · [How it's built](#how-its-built) · [Roadmap](#roadmap)

</div>

## Why this app

You're in bed, the laptop is playing YouTube across the room, and the next video is terrible. Getting
up is not an option.

YT Remote turns your phone into the remote. Pause, skip, change the volume or pick something else,
and set a timer so the laptop goes to sleep when you do. It drives the YouTube that's already open in
your own browser, so your subscriptions and recommendations are right there.

No ads, no account, no tracking. Your phone talks straight to your laptop over your own Wi-Fi.

## See it in action

<table>
<tr>
<td align="center" width="33%"><img src="docs/readme/demo-pick.gif" alt="Picking a video from the For you list; it starts playing on the laptop" width="250"></td>
<td align="center" width="33%"><img src="docs/readme/demo-lock.gif" alt="Pausing, playing and skipping from the phone's lock screen" width="250"></td>
<td align="center" width="33%"><img src="docs/readme/demo-sleep.gif" alt="Setting a 45 minute sleep timer that puts the laptop to sleep" width="250"></td>
</tr>
<tr>
<td align="center"><b>Pick something else</b><br>Your own feed, on your phone. Tap, and it plays on the laptop.</td>
<td align="center"><b>From the lock screen</b><br>Pause, skip or set the timer without unlocking.</td>
<td align="center"><b>Fall asleep</b><br>The laptop pauses, and can go to sleep too.</td>
</tr>
</table>

## Features

**Remote**

- Play, pause, skip, jump 10 seconds, or drag to any point in the video.
- Your phone's volume buttons change YouTube's volume, or the whole laptop's. You choose.
- Fullscreen, captions, playback speed and Skip ad, all from the pillow.

**Without opening the app**

- Full controls on the lock screen and in your notifications, with a one-tap 30 minute sleep timer.
- In the YouTube app, tap **Share → Play on laptop** to play a video there or add it to the queue.

**Pick what's next**

- **For you** and **Subs** are your own YouTube lists, and **Up next** follows what's playing.
- Search, or paste a link.
- Line up a queue. It plays in order and takes over from autoplay.

**Sleep**

- Stop after 15 minutes to 2 hours, or at the end of this video.
- Then just pause, turn the laptop's screen off, or put the whole laptop to sleep.
- The volume fades out over the last minute, and is back to normal in the morning.

**In the dark**

- The touchpad is a black screen you can use without looking: tap to pause, swipe up or down for
  volume, sideways to skip.
- The dim button turns off the backdrop and darkens everything else.

**Easy on the eyes**

- A liquid glass look: the video's artwork lights the screen, and the controls float over it.
- Drag the droplet in the tab bar to slide between screens.

**It just connects**

- The app finds your laptop on the Wi-Fi by itself. Type the 6-digit PIN once and you're paired.
- See which phones are paired in the extension's popup, and disconnect any of them.
- If your router gives the laptop a new address, the app finds it again.

## Screenshots

<table>
<tr>
<td><img src="docs/readme/screens/remote.png" alt="Remote: what's playing, playback buttons and volume" width="200"></td>
<td><img src="docs/readme/screens/browse.png" alt="Browse: your own For you list" width="200"></td>
<td><img src="docs/readme/screens/sleep.png" alt="Sleep: a running timer that will put the laptop to sleep" width="200"></td>
<td><img src="docs/readme/screens/touchpad.png" alt="Touchpad: a black screen with faint hints" width="200"></td>
</tr>
<tr>
<td align="center">Remote</td>
<td align="center">Browse</td>
<td align="center">Sleep</td>
<td align="center">Touchpad</td>
</tr>
<tr>
<td><img src="docs/readme/screens/lock.png" alt="Controls on the phone's lock screen" width="200"></td>
<td><img src="docs/readme/screens/share.png" alt="Sharing a video: play now or add to queue" width="200"></td>
<td><img src="docs/readme/screens/pair.png" alt="Pairing: the laptop was found, enter its PIN" width="200"></td>
<td></td>
</tr>
<tr>
<td align="center">Lock screen</td>
<td align="center">Share from YouTube</td>
<td align="center">Pairing</td>
<td></td>
</tr>
</table>

## Get the app

There are two halves: the laptop, which plays, and the phone, which controls it. Setup takes about
five minutes, once.

**1. The laptop** (Windows, with [Node.js](https://nodejs.org))

- [Download this project](https://github.com/YelloMush/yt-remote/archive/refs/heads/main.zip), unzip it
  somewhere permanent and double-click **`start.cmd`**. If Windows Firewall asks about Node.js, allow it
  on private networks.
- In Chrome, Edge, Brave or Opera, open `chrome://extensions`, turn on **Developer mode**, click
  **Load unpacked** and pick the **`extension`** folder.

**2. The phone**

| | How |
|---|---|
| **Android 8.0 or newer** | Download the APK from the [latest release](https://github.com/YelloMush/yt-remote/releases/latest), open it on your phone and allow "install unknown apps" when Android asks. |
| **iPhone, or no install** | Click the **YT Remote** icon in the laptop's browser and scan the QR code. The remote opens as a web page you can add to your home screen. The lock-screen controls, volume buttons and sharing need the Android app. |
| **Build it yourself** | Open the [`android`](android/) folder in Android Studio and press Run. |

**3. Pair them.** On the same Wi-Fi, open the app and click the **YT Remote** icon in the laptop's
browser and type the PIN it shows. The PIN works for five minutes, for one phone.

Starting it with Windows, updating and fixing problems are covered in the [setup guide](docs/SETUP.md).

### What it asks for

| Permission | Why |
|---|---|
| Internet and network state | To reach your laptop over Wi-Fi, and to load video thumbnails from YouTube. |
| Run in the background | To keep the lock-screen controls connected while something is playing. |
| Vibration | A small tap you can feel when you press a button. |

That's the whole list. No location, no contacts, no microphone.

## How it's built

```
phone app ──Wi-Fi──> server (Node, on the laptop) ──> browser extension ──> YouTube tab
```

| Folder | What it is |
|---|---|
| [`android/`](android/) | The app, in Kotlin. It owns the connection, the lock-screen controls, the volume buttons and sharing. |
| [`remote/`](remote/) | The remote's screens: one HTML page, used by both the app and the browser version. |
| [`server/`](server/) | Runs on the laptop: passes commands on, and looks after the queue, the sleep timer and Windows. |
| [`extension/`](extension/) | Drives the YouTube tab through YouTube's own player. |

No YouTube API key and no cloud server. Only paired phones can send commands, and only the extension
on the laptop itself can answer them. How that's protected, and what isn't, is in [SECURITY.md](SECURITY.md). The app is about 200 KB.

`npm test` in `server/` runs the server against a pretend phone and browser.

## Roadmap

| Version | When | What's in it |
|---|---|---|
| v1.0 | Nov 2026 | The remote, search and the sleep timer, as a web page |
| v1.1 | Dec 2026 | Fullscreen, the queue, your own feeds, laptop volume and the touchpad |
| v1.2 | Dec 2026 | The Android app: lock-screen controls, volume buttons, sharing and finding the laptop by itself |
| v1.3 | Dec 2026 | A new look in liquid glass |
| v1.4 | Dec 2026 | Safer pairing, and a popup that manages your phones |
| next | maybe | More ideas are in [IDEAS.md](IDEAS.md) |

What changed in each version is in the [changelog](CHANGELOG.md).

## Feedback

Found a bug, or have an idea? [Open an issue](https://github.com/YelloMush/yt-remote/issues/new). Your
phone model, your browser and a screenshot help a lot. If you like the project, a ⭐ helps others find it.

## License

YT Remote is free software under the [MIT license](LICENSE): use it, change it and share it.

Copyright © 2026 Somraj Sarkar ([@YelloMush](https://github.com/YelloMush)). Made with Kotlin, from bed.

This project isn't affiliated with YouTube or Google. The videos in the screenshots are open movies by
[Blender Studio](https://studio.blender.org), shared under Creative Commons Attribution.
