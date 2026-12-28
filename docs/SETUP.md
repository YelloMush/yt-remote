# Setup guide

The short version is in the [README](../README.md#get-the-app). This page has the details.

## The laptop

1. **Start the server:** double-click `start.cmd`, or run:
   ```bash
   cd server && npm install && npm start
   ```
   The first time, **Windows Firewall** asks about Node.js. Allow it for **Private** networks only, and
   check that Windows treats your home Wi-Fi as one: Settings → Network & internet → your Wi-Fi's properties →
   **Private network**. Otherwise your phone can't reach the laptop.
2. **Load the extension** in Chrome, Edge, Brave, Opera or Opera GX:
   - Open `chrome://extensions` (in Opera: `opera://extensions`) and turn on **Developer mode**.
   - Click **Load unpacked** and pick the `yt-remote/extension` folder.
   - The icon shows an `off` badge while the server isn't running. The badge disappears once it connects.
   - Opera GX: **GX Control** RAM/CPU limiters and tab snoozing can freeze the YouTube tab. Leave them
     off, or exclude YouTube.

### Start it with Windows (optional)

Press `Win + R`, type `shell:startup`, and put a shortcut to `start-hidden.vbs` in that folder. The server
then runs in the background at every login, with no window.

## The phone

**With the Android app:** open it on the same Wi-Fi and click the YT Remote icon in the laptop's browser.
The laptop appears in the app; type the PIN from the popup. If the laptop doesn't appear, tap **Type the
address instead**; the address is under the same icon.

**In a browser:** click the YT Remote icon and scan the QR code (`show-qr.cmd` shows the same code in a
window). The PIN is in the link, so there's nothing to type, and you only do this once. If the phone offers to **switch to the permanent
address**, accept: it looks like `http://your-laptop.local:8787` and keeps working when the router gives the
laptop a new address. To add the page to your home screen, use ⋮ → *Add to Home screen* on Android, or
Share → *Add to Home Screen* on iPhone.

## Good to know

- **The PIN** works for five minutes and lets in one phone. For the next phone, click the icon and choose *Pair
  another phone*.
- **Disconnecting a phone:** click the icon and press *Disconnect* next to it. It needs a new PIN to come back.
- **Two browsers:** the extension works in one browser at a time. To switch, click the icon in the other one and
  choose *Use this browser*.
- **Fullscreen** makes the browser window fullscreen and stretches the player over the page, because browsers
  only allow normal video fullscreen after a click on the laptop itself. Leave it from the phone, or with Esc
  or F11 on the laptop.
- **Lock-screen controls** let go of the laptop after about 30 minutes without anything playing, to save
  battery. Open the app to bring them back.
- **Updating:** replace the files, restart the server, and press the reload arrow on YT Remote in
  `chrome://extensions`. Install a newer APK over the old one; you stay paired.
- **Updating to 1.4:** update the laptop and the phone together, then pair once more. Load the extension
  again with **Load unpacked**, because the browser drops the old one when it restarts. Later updates only need the
  reload arrow.

## If something doesn't work

- **"Laptop not connected":** the browser isn't open, the extension is disabled, or the server just
  restarted and the extension hasn't reconnected yet (it retries every few seconds).
- **The phone can't find or reach the laptop:** check that the server is running, that both are on the same
  network, and that Windows Firewall allows Node.js on that kind of network. Some guest or "AP isolation" networks block
  devices from talking to each other.
- **Lock-screen controls disappear:** some phones stop background apps to save battery. Set YT Remote's
  battery use to *Unrestricted* in Android's app settings.
- **Too quiet at 100%:** YouTube's volume is capped by the Windows volume. Switch the slider to **Laptop**
  and raise that.
- **For you or Subs is empty:** sign in to YouTube in the laptop's browser.
- **Sleep laptop hibernates instead:** this happens where hibernation replaces sleep. Run `powercfg /h off`
  in an admin terminal if you want plain sleep.
- **"That PIN has expired":** click the icon for a new one. In the popup, *New PIN* replaces it right away.
- **Start over:** delete `server/config.json` and restart the server. Every phone has to pair again.
- **Search or the lists stop working:** they're read from YouTube's normal pages, so a change on YouTube's
  side can break them. The playback controls keep working.
- **Changing the port:** it's `8787`. If you change it (`PORT=xxxx`), also change `SERVER_URL` in
  `extension/background.js`. The app only finds laptops on 8787 by itself; otherwise type the address.
