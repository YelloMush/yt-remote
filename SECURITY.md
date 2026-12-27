# Security

YT Remote is made for your own home Wi-Fi. This page says what protects it, and what doesn't.

## What it does

- **Pairing needs the laptop in front of you.** The PIN only exists after you click the YT Remote icon, works
  for five minutes and one phone, and is thrown away after ten wrong tries.
- **Every phone gets its own key.** Phone and laptop agree on a secret key while pairing (ECDH on P-256),
  so neither the PIN nor the key travels over the Wi-Fi. Each new connection starts with both sides proving they
  have it (HMAC-SHA256 over fresh random numbers).
- **You decide who stays.** The popup lists the paired phones and can disconnect any of them.
- **Only this extension can drive YouTube**, only from the laptop itself, and it can only touch
  `www.youtube.com`.
- **Websites can't reach the server.** Requests from other pages, other domains or the internet are refused.
- **Nothing leaves your home.** No account, no cloud, no statistics. The phone loads video thumbnails from
  YouTube, and the laptop's browser uses YouTube as usual.

## What it doesn't do

- **The traffic isn't encrypted.** Someone on the same Wi-Fi with the right tools can see what you play and
  which buttons you press. Someone who can also change the traffic could take over a connection.
- **Don't pair on a network you don't trust**, such as a hotel, café or shared dorm. Don't forward the port (8787) in
  your router either.
- Anyone who can use the laptop's user account can read the keys in `server/config.json`.

## Versions

Only the latest version gets fixes. Versions before 1.4 used one fixed PIN for every phone and could be crashed
by a malformed request, so please update.

## Reporting a problem

Please don't open a public issue for a security problem. Use
[Report a vulnerability](https://github.com/YelloMush/yt-remote/security/advisories/new) instead; only the
maintainer sees it.
