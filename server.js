const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

// ─── Express Setup ─────────────────────────────────────────────────────────
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));

// ─── Room Management ───────────────────────────────────────────────────────
// rooms: Map<roomId, Map<socketId, username>>
const rooms = new Map();

function generateRoomId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz';
  let id = '';
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      id += chars[Math.floor(Math.random() * chars.length)];
    }
    if (i < 2) id += '-';
  }
  return id;
}

// ─── Routes ────────────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.render('index');
});

app.get('/room/:roomId', (req, res) => {
  const { roomId } = req.params;
  const name = req.query.name || '';
  res.render('room', { roomId, name });
});

// API to generate a room ID (used by "New Meeting" button)
app.get('/api/generate-room', (req, res) => {
  res.json({ roomId: generateRoomId() });
});

// ─── Socket.io Signaling ──────────────────────────────────────────────────
io.on('connection', (socket) => {
  let currentRoom = null;
  let currentUsername = null;

  // Join a room
  socket.on('join-room', ({ roomId, username }) => {
    currentRoom = roomId;
    currentUsername = username;
    socket.join(roomId);

    if (!rooms.has(roomId)) {
      rooms.set(roomId, new Map());
    }
    const roomUsers = rooms.get(roomId);

    // Send list of existing users to the new user
    const existingUsers = [];
    roomUsers.forEach((name, socketId) => {
      existingUsers.push({ socketId, username: name });
    });
    socket.emit('existing-users', existingUsers);

    // Notify others about the new user
    socket.to(roomId).emit('user-connected', {
      socketId: socket.id,
      username: username,
    });

    // Add user to room
    roomUsers.set(socket.id, username);

    // Broadcast room info
    io.to(roomId).emit('room-info', {
      roomId,
      participantCount: roomUsers.size,
    });

    console.log(`[${roomId}] ${username} joined (${roomUsers.size} participants)`);
  });

  // Relay WebRTC offer
  socket.on('offer', ({ toSocketId, offer, fromUsername }) => {
    socket.to(toSocketId).emit('offer', {
      fromSocketId: socket.id,
      fromUsername,
      offer,
    });
  });

  // Relay WebRTC answer
  socket.on('answer', ({ toSocketId, answer }) => {
    socket.to(toSocketId).emit('answer', {
      fromSocketId: socket.id,
      answer,
    });
  });

  // Relay ICE candidates
  socket.on('ice-candidate', ({ toSocketId, candidate }) => {
    socket.to(toSocketId).emit('ice-candidate', {
      fromSocketId: socket.id,
      candidate,
    });
  });

  // Chat messages
  socket.on('chat-message', ({ roomId, message }) => {
    io.to(roomId).emit('chat-message', {
      username: currentUsername,
      message,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      socketId: socket.id,
    });
  });

  // Handle disconnect
  socket.on('disconnect', () => {
    if (currentRoom && rooms.has(currentRoom)) {
      const roomUsers = rooms.get(currentRoom);
      roomUsers.delete(socket.id);

      if (roomUsers.size === 0) {
        rooms.delete(currentRoom);
      } else {
        socket.to(currentRoom).emit('user-disconnected', {
          socketId: socket.id,
          username: currentUsername,
        });

        io.to(currentRoom).emit('room-info', {
          roomId: currentRoom,
          participantCount: roomUsers.size,
        });
      }

      console.log(`[${currentRoom}] ${currentUsername} left (${roomUsers.size} participants)`);
    }
  });
});

// ─── Start Server ──────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 Server running at http://localhost:${PORT}`);
});