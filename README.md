# Meetroom

Video conference rooms with text chat. Node.js, Express, Socket.io (signaling), WebRTC (media), Tailwind CSS.

## Run

    npm install
    npm start

Open http://localhost:3000, start a meeting, and send the link to others.
Camera access needs HTTPS or localhost. For other devices on your network, put the app behind HTTPS.

## Features 

- Meeting rooms from a shareable link, no accounts
- Camera and microphone controls with mute indicators
- Screen sharing
- Live chat with unread badge
- Pre-join screen with camera preview
- Room size limit and chat flood control
- Light and dark mode (follows the system, with a toggle on every page)
- Admin page at `/admin`: open rooms, everyone connected with connect time and live duration, IP address, mic/camera state, connection history, and buttons to open any room or start a new one

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| PORT | 3000 | HTTP port |
| MAX_PEERS | 8 | Max people per room |
| ADMIN_USER | admin | Admin login name |
| ADMIN_PASSWORD | random, printed at startup | Admin password. Set this in production |
| TRUST_PROXY | off | Set to any value behind a reverse proxy to log the real client IP |
| TURN_URL | none | TURN server, e.g. turn:turn.example.com:3478 |
| TURN_USER / TURN_PASS | none | TURN credentials |

Add a TURN server (such as coturn) for users behind strict firewalls or symmetric NATs.

## Notes

Media is peer to peer (mesh), which works well up to about 6 to 8 people. For larger meetings, replace the mesh with an SFU such as mediasoup or LiveKit; the signaling and UI stay the same.

Tailwind loads from its CDN for zero-setup development. For production, build the CSS with the Tailwind CLI and replace the CDN script tag.
