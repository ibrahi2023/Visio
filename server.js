import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3004;
const MAX_PEERS = Number(process.env.MAX_PEERS || 8); // mesh topology: keep this small

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });
app.use(express.json());

// الغرف المسموح بفتحها (تم إنشاؤها من /create)
const ROOM_TTL_MS = 30 * 60 * 1000; // 30 دقيقة للغرف غير المستخدمة
const createdRooms = new Map(); // roomId -> expiresAt (timestamp)

function isRoomValid(roomId) {
  if (rooms.has(roomId)) return true;
  const expiresAt = createdRooms.get(roomId);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    createdRooms.delete(roomId);
    return false;
  }
  return true;
}

// تنظيف دوري كل 5 دقائق
setInterval(() => {
  const now = Date.now();
  for (const [roomId, expiresAt] of createdRooms.entries()) {
    if (now > expiresAt && !rooms.has(roomId)) {
      createdRooms.delete(roomId);
    }
  }
}, 5 * 60 * 1000).unref();

app.disable('x-powered-by');

// ---------- Admin ----------
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD||'akama2020@';
console.log(ADMIN_PASSWORD,ADMIN_USER)
if (!ADMIN_PASSWORD) {
  ADMIN_PASSWORD = crypto.randomBytes(6).toString('hex');
  console.log(`ADMIN_PASSWORD is not set. Temporary admin login: ${ADMIN_USER} / ${ADMIN_PASSWORD}`);
}
const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

function adminAuth(req, res, next) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && token) {
    const [user, ...rest] = Buffer.from(token, 'base64').toString().split(':');
    if (safeEqual(user, ADMIN_USER) && safeEqual(rest.join(':'), ADMIN_PASSWORD)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="Meetroom admin"').status(401).send('Authentication required');
}
app.use(express.static(path.join(__dirname, 'public')));

// ICE servers. Add a TURN server for users behind strict NATs (TURN_URL, TURN_USER, TURN_PASS).
app.get('/api/ice', (_req, res) => {
  const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL.split(','),
      username: process.env.TURN_USER,
      credential: process.env.TURN_PASS,
    });
  }
  res.json({ iceServers });
});

app.get('/admin', adminAuth, (_req, res) => res.sendFile(path.join(__dirname, 'admin', 'index.html')));
app.get('/create',adminAuth, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/api/admin/overview', adminAuth, (_req, res) => {
  res.set('Cache-Control', 'no-store').json({
    now: Date.now(),
    rooms: [...rooms].map(([id, room]) => ({
      id,
      startedAt: roomStarted.get(id),
      people: [...room].map(([sid, p]) => ({ id: sid, name: p.name, ip: p.ip, joinedAt: p.joinedAt, mic: p.mic, cam: p.cam })),
    })),
    history: [...history].reverse(),
  });
});
// إنشاء غرفة جديدة من صفحة /create فقط
app.post('/api/rooms', adminAuth, (_req, res) => {
  const part = (n) =>
    Array.from(crypto.randomBytes(n), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
  const roomId = `${part(3)}-${part(4)}-${part(3)}`;
  createdRooms.set(roomId, Date.now() + ROOM_TTL_MS);
  res.json({ roomId, expiresInMinutes: ROOM_TTL_MS / 60000 });
});

app.get('/api/rooms/:id/exists', (req, res) => {
  const id = clean(req.params.id, 64);
  res.json({ exists: isRoomValid(id) });
});

app.get('/healthz', (_req, res) => res.send('ok'));
app.get('/r/:id', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'room.html')));
app.get('/api/rooms/:id/exists', (req, res) => {
  const id = clean(req.params.id, 64);
  const exists = createdRooms.has(id) || rooms.has(id);
  res.json({ exists });
});
// rooms: roomId -> Map(socketId -> { name, mic, cam })
const rooms = new Map();
const roomStarted = new Map(); // roomId -> timestamp
const history = [];            // finished sessions, newest last, capped
const pushHistory = (entry) => { history.push(entry); if (history.length > 300) history.shift(); };
const clientIp = (socket) => {
  const fwd = process.env.TRUST_PROXY && String(socket.handshake.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return (fwd || socket.handshake.address || '').replace(/^::ffff:/, '');
};
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);

io.on('connection', (socket) => {
  let roomId = null;
  let recent = [];

  socket.on('join', (payload, cb) => {
    if (typeof cb !== 'function' || roomId) return;

    const id = clean(payload?.roomId, 64);
    const name = clean(payload?.name, 32) || 'Guest';
    if (!/^[\w-]{3,64}$/.test(id)) return cb({ error: 'Invalid meeting code.' });

    // رفض أي كود لم يتم إنشاؤه من /create
    if (!createdRooms.has(id) && !rooms.has(id)) {
      return cb({ error: 'This meeting does not exist. Create one from /create.' });
    }

    const room = rooms.get(id) || new Map();
    if (room.size >= MAX_PEERS) return cb({ error: `This meeting is full (${MAX_PEERS} people).` });

    const peers = [...room].map(([pid, p]) => ({ id: pid, name: p.name, mic: p.mic, cam: p.cam }));
    if (!rooms.has(id)) roomStarted.set(id, Date.now());
    room.set(socket.id, { name, mic: true, cam: true, ip: clientIp(socket), joinedAt: Date.now() });
    rooms.set(id, room);
    roomId = id;
    socket.join(id);
    socket.to(id).emit('peer-joined', { id: socket.id, name });
    cb({ ok: true, id: socket.id, peers });
  });
  // Relay WebRTC offers, answers and ICE candidates inside the same room only
  socket.on('signal', ({ to, data } = {}) => {
    if (!roomId || !rooms.get(roomId)?.has(to)) return;
    io.to(to).emit('signal', { from: socket.id, data });
  });

  socket.on('media-state', (s) => {
    const me = rooms.get(roomId)?.get(socket.id);
    if (!me) return;
    me.mic = !!s?.mic;
    me.cam = !!s?.cam;
    socket.to(roomId).emit('media-state', { id: socket.id, mic: me.mic, cam: me.cam });
  });

  socket.on('chat', (msg) => {
    const me = rooms.get(roomId)?.get(socket.id);
    const text = clean(msg?.text, 1000);
    if (!me || !text) return;
    const now = Date.now();
    recent = recent.filter((t) => now - t < 3000);
    if (recent.length >= 5) return; // basic flood control
    recent.push(now);
    io.to(roomId).emit('chat', { id: socket.id, name: me.name, text, ts: now });
  });

  socket.on('disconnect', () => {
    if (!roomId) return;
    const room = rooms.get(roomId);
    const me = room?.get(socket.id);
    if (me) pushHistory({ name: me.name, room: roomId, ip: me.ip, joinedAt: me.joinedAt, leftAt: Date.now() });
    room?.delete(socket.id);
    socket.to(roomId).emit('peer-left', { id: socket.id });
    if (room && room.size === 0) {
      rooms.delete(roomId);
      roomStarted.delete(roomId);
      createdRooms.delete(roomId);
    }
  });
});

server.listen(PORT, () => console.log(`Meetroom running on http://localhost:${PORT}`));
