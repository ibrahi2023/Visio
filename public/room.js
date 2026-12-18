const roomId = decodeURIComponent(location.pathname.split('/').pop());
const $ = (s) => document.querySelector(s);
const peers = new Map(); // id -> { id, name, pc, chain }

let socket;
let local = null;
let camTrack = null;
let screen = null;
let myId = null;
let myName = '';
let unread = 0;
let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
const media = { mic: true, cam: true };

const show = (el) => { el.classList.remove('hidden'); el.classList.add('flex'); };
const hide = (el) => { el.classList.add('hidden'); el.classList.remove('flex'); };

function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), 2200);
}

/* ---------- Local media ---------- */
async function getLocal() {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { width: 1280, height: 720 },
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch {
    try { return await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return null; }
  }
}

function setMic(on) {
  media.mic = on;
  local?.getAudioTracks().forEach((t) => (t.enabled = on));
  ['#mic', '#pre-mic'].forEach((s) => $(s).classList.toggle('off', !on));
  updateLocalTile();
  socket?.emit('media-state', media);
}

function setCam(on) {
  media.cam = on;
  local?.getVideoTracks().forEach((t) => (t.enabled = on));
  ['#cam', '#pre-cam'].forEach((s) => $(s).classList.toggle('off', !on));
  $('#preview-note').classList.toggle('hidden', on && !!camTrack);
  $('#preview-note').classList.toggle('flex', !on || !camTrack);
  updateLocalTile();
  socket?.emit('media-state', media);
}

/* ---------- Tiles ---------- */
function initials(name) {
  return name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
}

function makeTile(id, name, isLocal) {
  const d = document.createElement('div');
  d.id = 't-' + id;
  d.className = 'relative aspect-video w-full overflow-hidden rounded-xl bg-slate';
  d.innerHTML = `
    <video autoplay playsinline class="h-full w-full object-cover ${isLocal ? '-scale-x-100' : ''}" ${isLocal ? 'muted' : ''}></video>
    <div data-avatar class="absolute inset-0 hidden items-center justify-center bg-slate">
      <span data-initials class="flex h-20 w-20 items-center justify-center rounded-full bg-cobalt text-2xl font-bold text-white"></span>
    </div>
    <div class="absolute bottom-2 left-2 flex items-center gap-2 rounded-lg bg-black/60 px-2.5 py-1 text-sm text-white">
      <span data-name class="max-w-[10rem] truncate"></span>
      <span data-muted class="hidden rounded bg-signal px-1.5 text-xs font-bold">Muted</span>
    </div>`;
  d.querySelector('[data-name]').textContent = isLocal ? `${name} (You)` : name;
  d.querySelector('[data-initials]').textContent = initials(name);
  $('#grid').appendChild(d);
  layout();
  return d;
}

function setTileState(id, { mic, cam }) {
  const t = $('#t-' + id);
  if (!t) return;
  t.querySelector('[data-muted]').classList.toggle('hidden', mic);
  const av = t.querySelector('[data-avatar]');
  av.classList.toggle('hidden', cam);
  av.classList.toggle('flex', !cam);
}

function updateLocalTile() {
  setTileState('me', { mic: media.mic, cam: media.cam || !!screen });
}

function layout() {
  const n = $('#grid').children.length;
  const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
  $('#grid').style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  $('#grid').style.maxWidth = `${cols * 720}px`;
  $('#count').textContent = `${n} ${n === 1 ? 'person' : 'people'}`;
}

/* ---------- WebRTC ---------- */
function createPeer(id, name, state) {
  const pc = new RTCPeerConnection({ iceServers });
  const peer = { id, name, pc, chain: Promise.resolve() };
  peers.set(id, peer);

  if (local) local.getTracks().forEach((t) => pc.addTrack(t, local));
  // Make sure a video/audio transceiver exists even without a camera, so screen share can use it later
  if (!local?.getVideoTracks().length) pc.addTransceiver('video', { direction: 'sendrecv' });
  if (!local?.getAudioTracks().length) pc.addTransceiver('audio', { direction: 'sendrecv' });

  const tile = makeTile(id, name, false);
  setTileState(id, state || { mic: true, cam: true });

  pc.onicecandidate = (e) => e.candidate && socket.emit('signal', { to: id, data: { candidate: e.candidate } });
  pc.ontrack = (e) => {
    const v = tile.querySelector('video');
    if (v.srcObject !== e.streams[0]) v.srcObject = e.streams[0];
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') pc.restartIce?.();
  };
  return peer;
}

async function callPeer(peer) {
  const offer = await peer.pc.createOffer();
  await peer.pc.setLocalDescription(offer);
  socket.emit('signal', { to: peer.id, data: { sdp: peer.pc.localDescription } });
}

function removePeer(id) {
  const p = peers.get(id);
  if (!p) return;
  p.pc.close();
  peers.delete(id);
  $('#t-' + id)?.remove();
  layout();
}

/* ---------- Socket ---------- */
function connect() {
  socket = io();

  socket.on('connect', () => {
    socket.emit('join', { roomId, name: myName }, (res) => {
      if (res.error) {
        $('#join-error').textContent = res.error;
        $('#join-error').classList.remove('hidden');
        show($('#prejoin'));
        hide($('#app'));
        return;
      }
      [...peers.keys()].forEach(removePeer);
      myId = res.id;
      socket.emit('media-state', media);
      res.peers.forEach((p) => {
        const peer = createPeer(p.id, p.name, { mic: p.mic, cam: p.cam });
        callPeer(peer);
      });
    });
  });

  socket.on('peer-joined', ({ id, name }) => {
    createPeer(id, name);
    toast(`${name} joined`);
  });

  socket.on('peer-left', ({ id }) => {
    const name = peers.get(id)?.name;
    removePeer(id);
    if (name) toast(`${name} left`);
  });

  socket.on('signal', ({ from, data }) => {
    const p = peers.get(from);
    if (!p) return;
    p.chain = p.chain.then(async () => {
      if (data.sdp) {
        await p.pc.setRemoteDescription(data.sdp);
        if (data.sdp.type === 'offer') {
          await p.pc.setLocalDescription(await p.pc.createAnswer());
          socket.emit('signal', { to: from, data: { sdp: p.pc.localDescription } });
        }
      } else if (data.candidate) {
        try { await p.pc.addIceCandidate(data.candidate); } catch { /* ignore stale candidates */ }
      }
    }).catch(console.error);
  });

  socket.on('media-state', ({ id, mic, cam }) => setTileState(id, { mic, cam }));
  socket.on('chat', addMessage);
  socket.on('disconnect', () => toast('Connection lost. Reconnecting…'));
}

/* ---------- Chat ---------- */
const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function addMessage({ id, name, text, ts }) {
  const mine = id === myId;
  const li = document.createElement('li');
  li.className = `flex flex-col ${mine ? 'items-end' : 'items-start'}`;
  const meta = document.createElement('span');
  meta.className = 'mb-1 text-xs text-muted';
  meta.textContent = `${mine ? 'You' : name} · ${time(ts)}`;
  const body = document.createElement('p');
  body.className = `max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 ${mine ? 'bg-cobalt text-white' : 'bg-mist'}`;
  body.textContent = text;
  li.append(meta, body);
  $('#messages').appendChild(li);
  $('#messages').scrollTop = $('#messages').scrollHeight;
  if (!mine && $('#chat').classList.contains('hidden')) setUnread(unread + 1);
}

function setUnread(n) {
  unread = n;
  const b = $('#badge');
  b.textContent = n > 9 ? '9+' : n;
  b.style.display = n ? 'flex' : 'none';
}

function toggleChat(open = $('#chat').classList.contains('hidden')) {
  open ? show($('#chat')) : hide($('#chat'));
  $('#chat-btn').classList.toggle('on', open);
  if (open) { setUnread(0); $('#chat-input').focus(); }
}

/* ---------- Screen share ---------- */
function replaceVideo(track) {
  peers.forEach(({ pc }) => {
    const t = pc.getTransceivers().find((x) => x.receiver.track.kind === 'video');
    t?.sender.replaceTrack(track);
  });
}

async function toggleScreen() {
  if (screen) return stopScreen();
  try {
    screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
  } catch { return; }
  const track = screen.getVideoTracks()[0];
  track.onended = stopScreen;
  replaceVideo(track);
  const v = $('#t-me video');
  v.srcObject = screen;
  v.classList.remove('-scale-x-100');
  $('#screen').classList.add('on');
  updateLocalTile();
}

function stopScreen() {
  if (!screen) return;
  screen.getTracks().forEach((t) => t.stop());
  screen = null;
  replaceVideo(camTrack);
  const v = $('#t-me video');
  v.srcObject = local;
  v.classList.add('-scale-x-100');
  $('#screen').classList.remove('on');
  updateLocalTile();
}

/* ---------- Boot ---------- */
async function init() {
  $('#code').textContent = roomId;
  $('#room-code').textContent = roomId;
  $('#name').value = localStorage.getItem('meetroom-name') || '';

  local = await getLocal();
  camTrack = local?.getVideoTracks()[0] || null;
  if (local) $('#preview').srcObject = local;
  if (!local?.getAudioTracks().length) $('#pre-mic').classList.add('off');
  if (!camTrack) { media.cam = false; $('#pre-cam').classList.add('off'); }
  setCam(media.cam);

  try {
    const res = await fetch('/api/ice');
    iceServers = (await res.json()).iceServers;
  } catch { /* fall back to default STUN */ }

  if (!navigator.mediaDevices?.getDisplayMedia) $('#screen').style.display = 'none';
}

$('#pre-mic').onclick = () => setMic(!media.mic);
$('#pre-cam').onclick = () => camTrack && setCam(!media.cam);
$('#mic').onclick = () => setMic(!media.mic);
$('#cam').onclick = () => camTrack && setCam(!media.cam);
$('#screen').onclick = toggleScreen;
$('#chat-btn').onclick = () => toggleChat();
$('#chat-close').onclick = () => toggleChat(false);

$('#copy').onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); toast('Invite link copied'); }
  catch { toast('Copy failed. Share the page address instead.'); }
};

$('#leave').onclick = () => {
  socket?.disconnect();
  local?.getTracks().forEach((t) => t.stop());
  screen?.getTracks().forEach((t) => t.stop());
  location.href = '/';
};

$('#chat-form').onsubmit = (e) => {
  e.preventDefault();
  const text = $('#chat-input').value.trim();
  if (!text) return;
  socket.emit('chat', { text });
  $('#chat-input').value = '';
};

$('#join-form').onsubmit = (e) => {
  e.preventDefault();
  myName = $('#name').value.trim();
  if (!myName) return;
  localStorage.setItem('meetroom-name', myName);
  $('#join-error').classList.add('hidden');
  hide($('#prejoin'));
  show($('#app'));
  if (!$('#t-me')) {
    const t = makeTile('me', myName, true);
    t.querySelector('video').srcObject = local;
  }
  setMic(media.mic);
  connect();
};

init();
