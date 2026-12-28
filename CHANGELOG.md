# Changelog

## v1.4.0 · 2026-12-27 · Safer pairing

**Update the laptop and the phone together, load the extension again, then pair once more.** The steps are in the [setup guide](docs/SETUP.md#good-to-know).

- The PIN now works for five minutes and one phone, instead of forever. Each phone then gets its own secret key, which never travels over the Wi-Fi.
- A new popup for the extension: see which phones are paired, add one, or disconnect one.
- The extension asks for less: it can only see YouTube, not your other tabs. It checks the page less often while your phone's screen is off.
- With the extension in two browsers, they no longer fight over the connection. You choose which one to use.
- Fixed: a malformed request could stop the server.
- Fixed: other browser extensions could ask the server for the PIN, and websites that knew it could connect.
- Fixed: adding a huge amount of time to the sleep timer could set it off at once.
- What's protected and what isn't is written down in [SECURITY.md](SECURITY.md).

## v1.3.0 · 2026-12-25 · Liquid glass

- A new look in glass: the video's artwork softly lights the whole screen, and the tab bar, mini player and dialogs float over it and bend what scrolls beneath them.
- The droplet in the tab bar and the pickers slides to your choice. You can also drag it.
- The touchpad has its own button beside the tab bar. It stays pure black, and the dim button turns the backdrop off.
- The app fills the whole screen, behind the status bar.
- Sharing from YouTube opens a glass sheet at the bottom, within reach of your thumb.
- The server ignores malformed messages instead of stopping, and notes unexpected errors in `server/error.log`.

## v1.2.0 · 2026-12-25 · The Android app

- A real Android app, with the same screens as the web page.
- Controls on the lock screen and in notifications: play, pause, skip, seek, back 10 seconds (or Skip ad), and a sleep timer.
- The phone's volume buttons change YouTube's or the laptop's volume, even from the lock screen.
- Share a video from the YouTube app to play it on the laptop or add it to the queue.
- The app finds the laptop on the Wi-Fi by itself, and finds it again when its address changes.
- The touchpad keeps the screen on at its dimmest.
- The PIN is easy to read in the extension's popup, and there's a new icon.

## v1.1.0 · 2026-12-25

- Fullscreen, a queue, your own For you and Subs lists, laptop volume, and the touchpad.
- A permanent address for the web page, so home-screen shortcuts keep working.

## v1.0.0 · 2026-11-15

- The first version: a web page that controls YouTube on the laptop, with search and a sleep timer.
