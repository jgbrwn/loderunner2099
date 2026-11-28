# Security notes

This is a public, accountless game. The important boundaries are the Go static/API/WebSocket
server, the owner-only operations dashboard, and the Android TV WebView bridge. The deterministic
simulation, level generation, scoring, rendering, audio and ordinary controls are not a policy
boundary and must not be changed as part of routine hardening.

## Existing controls

- Self-hosted scripts with a restrictive CSP, no HTML/API caching by the service worker,
  `nosniff`, frame/referrer/permissions policies.
- Same-origin WebSockets (with an explicit optional origin allowlist), cryptographically random
  four-character pairing codes, hashed TV ownership tokens, bounded rooms/pads/frames/queues,
  unknown-code throttling and per-IP connection limits.
- Validated player-name, seed/difficulty, radio-metadata and cover-art inputs. Radio artwork
  is displayed by the client; the Go server does not fetch arbitrary client URLs.
- Android WebView file/content access, mixed content and geolocation disabled.

## Follow-up pass

- The private stats listener requires `STATS_OWNER_EMAIL` to match the authenticated exe.dev
  identity. Direct remote requests, spoofed identity/forwarding headers and missing owner
  configuration fail closed. Loopback requests without identity headers remain available for VM operations.
- Each WebSocket has its own generous burst/steady-state message budget (no persistent per-key
  map). Ordinary phone input/keepalive rates are far below the limit; sustained floods close
  only the offending connection.
- Spectator pads cannot forward keyboard/menu commands to the TV. Player slots 1 and 2 retain
  their existing movement, menu and shortcut controls.
- Android uses exact scheme/host/effective-port origin checks, real numeric private-IP checks
  for cleartext development URLs, and restricts native bridge access to the configured page.
  External radio media is unaffected; cross-origin document subframes are blocked.
- Production builds use a supported Go toolchain (`/usr/local/go/bin/go` when installed), and
  the JavaScript build/test dependencies are kept patched.

## Verification and scope

Run `npm test`, `npm run build`, `go test -race ./...`, `go vet ./...`, and
`android/test-url-policy.sh`. `android/build.sh` compiles and signs the APK. Browser smoke tests
should cover the title screen, a seeded game, real keyboard movement/digging, and TV/phone pairing.
No physical Android TV, Bluetooth controller or mobile-device testing is implied by host-side tests.

Pairing codes grant control of the associated public game session, not an account. As before,
tokenless rooms may be reclaimed by someone who knows their code during the brief reconnect
window; TVs normally retain a random ownership token in local storage. Do not treat pairing
as protection for private data or use the room code as an authentication credential.

See `DEPLOYMENT.md` for stats identity configuration and `docs/overhaul/PROTOCOL.md` for the
pairing protocol.
