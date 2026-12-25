# yt-remote

Control YouTube on your laptop from your phone while you're in bed: playback, fullscreen, YouTube and Windows volume,
your own feed, a queue, and a sleep timer that can turn the screen off or put the laptop to sleep.

```
phone browser  ──Wi-Fi──>  server (Node, on laptop)  ──localhost──>  Chrome extension  ──>  YouTube tab
```

| Folder       | What it is |
|--------------|------------|
| `server/`    | Serves the phone page, relays commands, runs the queue, sleep timer and Windows actions |
| `extension/` | Chrome extension that drives the YouTube tab through YouTube's own player API |
| `remote/`    | The phone remote (a single HTML page you can add to your home screen) |

## Setup (one time)

1. **Start the server:** double-click `start.cmd`, or run:
   ```bash
   cd server && npm install && npm start
   ```
   The first time, **Windows Firewall** asks about Node.js. Allow it on **Private networks**, otherwise your
   phone can't reach the laptop.
2. **Load the extension in Chrome** (Edge, Brave and Opera / Opera GX work the same way):
   - Open `chrome://extensions` (in Opera: `opera://extensions`) and turn on **Developer mode**.
   - Opera GX: if you use **GX Control** RAM/CPU limiters or tab snoozing, they can freeze the YouTube tab.
     Leave them off, or exclude YouTube.
   - Click **Load unpacked** and pick the `yt-remote/extension` folder.
   - The extension icon shows an `off` badge while the server isn't running. The badge disappears once it connects.
3. **Pair your phone:** make sure the phone is on the same Wi-Fi, click the **YT Remote** icon in the laptop's browser,
   and scan the QR code. (`show-qr.cmd` shows the same code in a window.) The PIN is in the link, so you only do this once.
   If the phone offers to **switch to the permanent address**, accept: it looks like `http://your-laptop.local:8787` and
   keeps working when the router gives the laptop a new IP address.
4. **Optional: add the page to your home screen** so it opens like an app.
   On Android Chrome, use ⋮ → *Add to Home screen*. On iPhone Safari, use Share → *Add to Home Screen*.

## Using it

- **Remote:** playback, volume, fullscreen, captions, speed, and the queue. The volume switch picks between YouTube's own
  volume and the laptop's Windows volume.
- **Browse:** *For you* and *Subs* are your own YouTube lists, read through the signed-in browser. *Up next* follows the
  current video. Tap a video to play it, **+** to queue it, or tap the open tab again to refresh. Search takes links too.
- **Sleep:** the sleep timer, plus screen off / sleep right now.
- **Touchpad:** a black screen you can use without looking. Tap to play or pause, swipe up or down for volume, sideways to skip.

Fullscreen makes the browser window fullscreen and stretches the player over the page, because browsers only allow normal
video fullscreen after a click on the laptop itself. Leave it from the phone, or with Esc or F11 on the laptop.

## Auto-start with Windows (optional)

Press `Win + R`, type `shell:startup`, and put a shortcut to `start-hidden.vbs` in that folder.
The server will then run in the background at every login, with no window.

## Sleep timer

- Presets from 15 min to 2 h, or **End of video** (stops before autoplay starts the next one).
- **Afterwards:** *Just pause*, *+ Screen off* (turns off the monitor, while the laptop and audio stay on),
  or *+ Sleep PC*.
- **Fade:** lowers the volume gradually over the last minute, then puts it back after pausing,
  so it isn't silent tomorrow.
- **+15 min** extends a running timer.

## Notes / troubleshooting

- **Phone says "laptop not connected":** Chrome isn't open, the extension is disabled, or the server was restarted
  and the extension hasn't reconnected yet (it retries every few seconds).
- **Phone can't open the page:** check the firewall prompt from step 1, and that both devices are on the same
  network. Some guest or "AP isolation" Wi-Fi networks block device-to-device traffic.
- **After updating this project:** restart the server, and press the reload arrow on YT Remote in `chrome://extensions`
  (`opera://extensions` in Opera).
- **New PIN:** delete `server/config.json` and restart the server.
- **Sleep PC hibernates instead of sleeping:** this happens on machines where hibernation replaces sleep. Run
  `powercfg /h off` in an admin terminal if you want plain sleep.
- **Too quiet at 100%:** YouTube's volume is capped by the Windows volume. Switch the slider to **Laptop** and raise that.
- **For you or Subs is empty:** sign in to YouTube in the laptop's browser.
- **Search and the lists** are read from YouTube's normal pages (no API key). If YouTube changes its page format, these may
  break, but the playback controls keep working.
- The port is `8787`. If you change it (`PORT=xxxx`), also change `SERVER_URL` in `extension/background.js`.

## Tests

`npm test` in `server/` runs the server against a fake extension and phone.

## License

[MIT](LICENSE)
