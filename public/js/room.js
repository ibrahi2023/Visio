// ─── Room Configuration ─────────────────────────────────────────────────────
const CONFIG = window.__ROOM_CONFIG__ || {};
const ROOM_ID = CONFIG.roomId || 'unknown';
const INITIAL_NAME = CONFIG.initialName || '';

// ─── DOM References ─────────────────────────────────────────────────────────
const videoGrid = document.getElementById('video-grid');
const videoGridContainer = document.getElementById('video-grid-container');
const participantCountEl = document.getElementById('participant-count');
const timerEl = document.getElementById('timer');
const roomIdDisplay = document.getElementById('room-id-display');
const chatSidebar = document.getElementById('chat-sidebar');
const chatMessages = document.getElementById('chat-messages');
const chatInput = document.getElementById('chat-input');
const chatBadge = document.getElementById('chat-badge');
const nameOverlay = document.getElementById('name-overlay');
const connectingOverlay = document.getElementById('connecting-overlay');
const overlayNameInput = document.getElementById('overlay-name');
const muteBtn = document.getElementById('mute-btn');
const muteIcon = document.getElementById('mute-icon');
const cameraBtn = document.getElementById('camera-btn');
const cameraIcon = document.getElementById('camera-icon');
const screenBtn = document.getElementById('screen-btn');
const screenIcon = document.getElementById('screen-icon');

// ─── State ──────────────────────────────────────────────────────────────────
const socket = io();
const peers = new Map(); // socketId -> RTCPeerConnection
const videoElements = new Map(); // socketId -> { video, tile }
const iceCandidatesQueue = new Map(); // socketId -> RTCIceCandidate[]

let localStream = null;
let cameraStream = null;
let screenStream = null;
let isMuted = false;
let isCameraOff = false;
let isScreenSharing = false;
let isChatOpen = false;
let localSocketId = null;
let username = INITIAL_NAME;
let unreadChatCount = 0;
let timerInterval = null;
let startTime = Date.now();

// ─── WebRTC Configuration ───────────────────────────────────────────────────
const rtcConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
  ],
};

// ─── Initialization ─────────────────────────────────────────────────────────
async function init() {
  roomIdDisplay.textContent = ROOM_ID;
  startTimer();

  // Check for username
  if (username && username.trim()) {
    await startMeeting();
  } else {
    const saved = sessionStorage.getItem('kmeet-username');
    if (saved && saved.trim()) {
      username = saved;
      await startMeeting();
    } else {
      nameOverlay.classList.remove('hidden');
      overlayNameInput.focus();
    }
  }
}

function submitName() {
  const name = overlayNameInput.value.trim();
  if (!name) {
    overlayNameInput.focus();
    return;
  }
  username = name;
  sessionStorage.setItem('kmeet-username', username);
  nameOverlay.classList.add('hidden');
  startMeeting();
}

async function startMeeting() {
  try {
    // Get local media
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    localStream = cameraStream;

    // Display local video
    addLocalVideo(localStream);

    // Join the room
    socket.emit('join-room', { roomId: ROOM_ID, username });

    // Hide connecting overlay
    connectingOverlay.classList.add('hidden');

    // Set up keyboard shortcuts
    setupKeyboardShortcuts();
  } catch (err) {
    console.error('Failed to get media:', err);
    connectingOverlay.innerHTML = `
      <div class="text-center px-6">
        <div class="w-16 h-16 rounded-full bg-red-500/20 flex items-center justify-center mx-auto mb-4">
          <span class="material-symbols-outlined text-red-400 text-3xl">error</span>
        </div>
        <h3 class="text-lg font-semibold mb-2">Camera & Microphone Access Required</h3>
        <p class="text-zinc-500 text-sm mb-4">Please allow access to your camera and microphone to join the meeting.</p>
        <button onclick="location.reload()" class="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-medium transition">
          Retry
        </button>
      </div>
    `;
  }
}

// ─── Video Grid Management ──────────────────────────────────────────────────
function addLocalVideo(stream) {
  const tile = createVideoTile('local', username, true);
  const video = tile.querySelector('video');
  video.srcObject = stream;
  video.muted = true; // Mute local audio to prevent echo
  video.autoplay = true;
  video.playsInline = true;

  videoGrid.appendChild(tile);
  updateGridLayout();
}

function createVideoTile(socketId, name, isLocal = false, isScreen = false) {
  const tile = document.createElement('div');
  tile.className = `video-tile ${isLocal ? 'local' : ''} ${isScreen ? 'screen-share' : ''}`;
  tile.id = `tile-${socketId}`;

  tile.innerHTML = `
    <video autoplay playsinline ${isLocal ? 'muted' : ''}></video>
    <div class="user-label">
      ${isLocal ? '<span class="you-badge">You</span>' : ''}
      <span class="name">${escapeHtml(name)}</span>
    </div>
    <div class="muted-indicator hidden">
      <span class="material-symbols-outlined text-sm">mic_off</span>
    </div>
  `;

  return tile;
}

function addRemoteVideo(socketId, name, stream) {
  const tile = createVideoTile(socketId, name, false);
  const video = tile.querySelector('video');
  video.srcObject = stream;
  video.autoplay = true;
  video.playsInline = true;

  videoGrid.appendChild(tile);
  videoElements.set(socketId, { tile, video });

  updateGridLayout();
}

function removeRemoteVideo(socketId) {
  const entry = videoElements.get(socketId);
  if (entry) {
    entry.tile.remove();
    videoElements.delete(socketId);
  }

  // Close peer connection
  const pc = peers.get(socketId);
  if (pc) {
    pc.close();
    peers.delete(socketId);
  }

  updateGridLayout();
}

function updateGridLayout() {
  const totalVideos = videoElements.size + 1; // +1 for local
  let columns;

  if (totalVideos <= 1) columns = 1;
  else if (totalVideos <= 4) columns = 2;
  else if (totalVideos <= 9) columns = 3;
  else if (totalVideos <= 16) columns = 4;
  else columns = 5;

  videoGrid.style.gridTemplateColumns = `repeat(${columns}, 1fr)`;

  // Adjust tile size for single participant
  if (totalVideos === 1) {
    videoGrid.style.maxWidth = '800px';
    videoGrid.style.margin = '0 auto';
    videoGrid.style.width = '100%';
  } else {
    videoGrid.style.maxWidth = 'none';
    videoGrid.style.margin = '0';
  }
}

// ─── WebRTC Peer Connection ─────────────────────────────────────────────────
function createPeerConnection(socketId) {
  const pc = new RTCPeerConnection(rtcConfig);

  // Add local tracks
  if (localStream) {
    localStream.getTracks().forEach((track) => {
      pc.addTrack(track, localStream);
    });
  }

  // Handle ICE candidates
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      socket.emit('ice-candidate', {
        toSocketId: socketId,
        candidate: event.candidate,
      });
    }
  };

  // Handle incoming tracks
  pc.ontrack = (event) => {
    const entry = videoElements.get(socketId);
    if (entry && entry.video) {
      entry.video.srcObject = event.streams[0];
    }
  };

  // Handle connection state
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      console.warn(`Connection to ${socketId} ${pc.connectionState}`);
    }
  };

  // Handle ICE connection state
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === 'failed') {
      console.warn(`ICE connection failed for ${socketId}`);
    }
  };

  peers.set(socketId, pc);
  iceCandidatesQueue.set(socketId, []);

  return pc;
}

// Create offer to a peer
async function createOffer(socketId, otherUsername) {
  const pc = createPeerConnection(socketId);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  socket.emit('offer', {
    toSocketId: socketId,
    offer: pc.localDescription,
    fromUsername: username,
  });
}

// Handle incoming offer
async function handleOffer(fromSocketId, fromUsername, offer) {
  const pc = createPeerConnection(fromSocketId);
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);

  socket.emit('answer', {
    toSocketId: fromSocketId,
    answer: pc.localDescription,
  });

  // Flush queued ICE candidates
  const queued = iceCandidatesQueue.get(fromSocketId) || [];
  for (const candidate of queued) {
    try {
      await pc.addIceCandidate(candidate);
    } catch (err) {
      console.error('Error adding queued ICE candidate:', err);
    }
  }
  iceCandidatesQueue.set(fromSocketId, []);
}

// Handle incoming answer
async function handleAnswer(fromSocketId, answer) {
  const pc = peers.get(fromSocketId);
  if (pc && !pc.remoteDescription) {
    await pc.setRemoteDescription(new RTCSessionDescription(answer));
  }
}

// Handle incoming ICE candidate
async function handleIceCandidate(fromSocketId, candidate) {
  const pc = peers.get(fromSocketId);
  if (pc && pc.remoteDescription) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.error('Error adding ICE candidate:', err);
    }
  } else {
    // Queue candidate
    if (!iceCandidatesQueue.has(fromSocketId)) {
      iceCandidatesQueue.set(fromSocketId, []);
    }
    iceCandidatesQueue.get(fromSocketId).push(new RTCIceCandidate(candidate));
  }
}

// ─── Socket.io Events ──────────────────────────────────────────────────────
socket.on('connect', () => {
  localSocketId = socket.id;
});

socket.on('existing-users', async (users) => {
  for (const user of users) {
    if (user.socketId === socket.id) continue;
    await createOffer(user.socketId, user.username);
    // Create a placeholder video element that will be filled when tracks arrive
    addRemoteVideo(user.socketId, user.username, null);
  }
});

socket.on('user-connected', async (user) => {
  if (user.socketId === socket.id) return;
  // The new user will send offers to us, so just create a placeholder
  addRemoteVideo(user.socketId, user.username, null);
});

socket.on('offer', async ({ fromSocketId, fromUsername, offer }) => {
  // Create placeholder if not exists
  if (!videoElements.has(fromSocketId)) {
    addRemoteVideo(fromSocketId, fromUsername, null);
  }
  await handleOffer(fromSocketId, fromUsername, offer);
});

socket.on('answer', async ({ fromSocketId, answer }) => {
  await handleAnswer(fromSocketId, answer);
});

socket.on('ice-candidate', async ({ fromSocketId, candidate }) => {
  await handleIceCandidate(fromSocketId, candidate);
});

socket.on('user-disconnected', ({ socketId, username }) => {
  removeRemoteVideo(socketId);
});

socket.on('room-info', ({ participantCount }) => {
  participantCountEl.textContent = participantCount;
});

socket.on('chat-message', ({ username: senderName, message, timestamp, socketId }) => {
  addChatMessage(senderName, message, timestamp, socketId === socket.id);
});

// ─── Chat ──────────────────────────────────────────────────────────────────
function toggleChat() {
  isChatOpen = !isChatOpen;
  if (isChatOpen) {
    chatSidebar.style.maxWidth = '320px';
    chatSidebar.style.opacity = '1';
    chatSidebar.style.pointerEvents = 'auto';
    chatBadge.classList.add('hidden');
    unreadChatCount = 0;
    setTimeout(() => chatInput.focus(), 300);
  } else {
    chatSidebar.style.maxWidth = '0';
    chatSidebar.style.opacity = '0';
    chatSidebar.style.pointerEvents = 'none';
  }
}

function sendChatMessage() {
  const message = chatInput.value.trim();
  if (!message) return;
  socket.emit('chat-message', { roomId: ROOM_ID, message });
  chatInput.value = '';
  chatInput.focus();
}

function addChatMessage(sender, text, timestamp, isOwn = false) {
  const div = document.createElement('div');
  div.className = `chat-message ${isOwn ? 'own' : ''}`;
  div.innerHTML = `
    <span class="sender">${isOwn ? 'You' : escapeHtml(sender)}</span>
    <span class="text">${escapeHtml(text)}</span>
    <span class="time">${timestamp}</span>
  `;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;

  if (!isChatOpen && !isOwn) {
    unreadChatCount++;
    chatBadge.textContent = unreadChatCount;
    chatBadge.classList.remove('hidden');
  }
}

// ─── Controls ──────────────────────────────────────────────────────────────
function toggleMute() {
  if (!localStream) return;
  isMuted = !isMuted;
  localStream.getAudioTracks().forEach((track) => (track.enabled = !isMuted));

  // Update UI
  if (isMuted) {
    muteBtn.classList.add('active-muted');
    muteIcon.textContent = 'mic_off';
    showLocalMutedIndicator(true);
  } else {
    muteBtn.classList.remove('active-muted');
    muteIcon.textContent = 'mic';
    showLocalMutedIndicator(false);
  }
}

function toggleCamera() {
  if (!localStream) return;
  isCameraOff = !isCameraOff;
  localStream.getVideoTracks().forEach((track) => (track.enabled = !isCameraOff));

  // Update UI
  if (isCameraOff) {
    cameraBtn.classList.add('active-muted');
    cameraIcon.textContent = 'videocam_off';
  } else {
    cameraBtn.classList.remove('active-muted');
    cameraIcon.textContent = 'videocam';
  }
}

async function toggleScreenShare() {
  if (isScreenSharing) {
    await stopScreenShare();
  } else {
    await startScreenShare();
  }
}

async function startScreenShare() {
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 } },
      audio: false,
    });

    isScreenSharing = true;

    // Update local video display
    const localTile = document.getElementById('tile-local');
    if (localTile) {
      const video = localTile.querySelector('video');
      const originalStream = video.srcObject;
      video.srcObject = screenStream;
      localTile.classList.add('screen-share');

      // Add screen share indicator
      if (!localTile.querySelector('.screen-share-indicator')) {
        const indicator = document.createElement('div');
        indicator.className = 'screen-share-indicator';
        indicator.innerHTML = '<span class="material-symbols-outlined text-sm">screen_share</span> Sharing';
        localTile.appendChild(indicator);
      }
    }

    // Replace video track on all peer connections
    const screenVideoTrack = screenStream.getVideoTracks()[0];
    for (const [socketId, pc] of peers) {
      const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender) {
        await sender.replaceTrack(screenVideoTrack);
      }
    }

    // Update screen button UI
    screenBtn.classList.add('active-muted');
    screenIcon.textContent = 'stop_screen_share';

    // Handle user stopping share via browser UI
    screenStream.getVideoTracks()[0].addEventListener('ended', async () => {
      if (isScreenSharing) {
        await stopScreenShare();
      }
    });
  } catch (err) {
    console.error('Error starting screen share:', err);
  }
}

async function stopScreenShare() {
  if (!isScreenSharing) return;

  isScreenSharing = false;

  // Get the camera video track
  const cameraVideoTrack = cameraStream.getVideoTracks()[0];

  // Replace track on all peer connections
  for (const [socketId, pc] of peers) {
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) {
      await sender.replaceTrack(cameraVideoTrack);
    }
  }

  // Stop screen share tracks
  if (screenStream) {
    screenStream.getTracks().forEach((track) => track.stop());
    screenStream = null;
  }

  // Restore local video display
  const localTile = document.getElementById('tile-local');
  if (localTile) {
    const video = localTile.querySelector('video');
    video.srcObject = cameraStream;
    localTile.classList.remove('screen-share');

    // Remove screen share indicator
    const indicator = localTile.querySelector('.screen-share-indicator');
    if (indicator) indicator.remove();
  }

  // Update UI
  screenBtn.classList.remove('active-muted');
  screenIcon.textContent = 'screen_share';
}

function showLocalMutedIndicator(show) {
  const localTile = document.getElementById('tile-local');
  if (localTile) {
    const indicator = localTile.querySelector('.muted-indicator');
    if (indicator) {
      if (show) indicator.classList.remove('hidden');
      else indicator.classList.add('hidden');
    }
  }
}

function leaveMeeting() {
  // Close all peer connections
  peers.forEach((pc) => pc.close());
  peers.clear();

  // Stop all tracks
  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
  }
  if (screenStream) {
    screenStream.getTracks().forEach((track) => track.stop());
  }

  // Disconnect socket
  socket.disconnect();

  // Clear timer
  if (timerInterval) clearInterval(timerInterval);

  // Redirect to home
  window.location.href = '/';
}

function copyRoomLink() {
  const url = window.location.href;
  navigator.clipboard
    .writeText(url)
    .then(() => {
      const btn = event.target.closest('button');
      const originalText = btn.querySelector('span:last-child').textContent;
      btn.querySelector('span:last-child').textContent = 'check';
      setTimeout(() => {
        btn.querySelector('span:last-child').textContent = originalText;
      }, 1500);
    })
    .catch((err) => {
      // Fallback
      const textarea = document.createElement('textarea');
      textarea.value = url;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    });
}

// ─── Timer ─────────────────────────────────────────────────────────────────
function startTimer() {
  startTime = Date.now();
  timerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    const mins = Math.floor(elapsed / 60);
    const secs = elapsed % 60;
    timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }, 1000);
}

// ─── Keyboard Shortcuts ────────────────────────────────────────────────────
function setupKeyboardShortcuts() {
  document.addEventListener('keydown', (event) => {
    // Ignore if typing in an input
    if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA') return;

    switch (event.key.toLowerCase()) {
      case 'm':
        toggleMute();
        break;
      case 'c':
        toggleCamera();
        break;
      case 'h':
        toggleChat();
        break;
      case 's':
        toggleScreenShare();
        break;
    }
  });
}

// ─── Utilities ─────────────────────────────────────────────────────────────
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ─── Handle page unload ────────────────────────────────────────────────────
window.addEventListener('beforeunload', () => {
  peers.forEach((pc) => pc.close());
  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
  }
  if (screenStream) {
    screenStream.getTracks().forEach((track) => track.stop());
  }
});

// ─── Initialize ─────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', init);