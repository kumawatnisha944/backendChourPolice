const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const ROLE_SCORES = { chour: 0, police: 100, rani: 1000, raja: 500 };
const ROLES = ['chour', 'police', 'rani', 'raja'];

const app = express();
app.use(cors());

// ✅ Serve front-end files
app.use(express.static(path.join(__dirname, '../client')));
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, '../client/index.html')));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const rooms = new Map();

function createRoom(code) {
  rooms.set(code, {
    code,
    players: [],
    hostId: null,
    round: 0,
    scores: new Map(),
    assigned: [],
    history: [],
  });
}

function shuffleRoles() {
  const arr = ROLES.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

io.on('connection', (socket) => {
  let currentRoom = null;
  let myName = null;

  socket.on('join', ({ roomCode, name }) => {
    if (!rooms.has(roomCode)) createRoom(roomCode);
    const room = rooms.get(roomCode);

    if (room.players.length >= 4) {
      socket.emit('errorMsg', 'Room full (4/4).');
      return;
    }

    room.players.push({ id: socket.id, name });
    myName = name;
    currentRoom = roomCode;
    if (!room.hostId) room.hostId = socket.id;
    if (!room.scores.has(name)) room.scores.set(name, 0);

    socket.join(roomCode);
    io.to(roomCode).emit('roomState', {
      players: room.players.map(p => p.name),
      hostId: room.hostId,
      round: room.round
    });
  });

  socket.on('startRound', () => {
    if (!currentRoom) return;
    const room = rooms.get(currentRoom);
    if (!room || socket.id !== room.hostId) return;

    if (room.players.length !== 4) {
      io.to(socket.id).emit('errorMsg', 'Need exactly 4 players to start.');
      return;
    }

    if (room.round >= 7) {
      io.to(currentRoom).emit('errorMsg', 'Game already has 7 rounds.');
      return;
    }

    room.round += 1;
    room.assigned = shuffleRoles();
    room.history.push([...room.assigned]);

    room.players.forEach((p, idx) => {
      io.to(p.id).emit('yourRole', { role: room.assigned[idx], index: idx });
    });

    const policeIndex = room.assigned.indexOf('police');
    io.to(currentRoom).emit('roundStart', {
      round: room.round,
      players: room.players.map(p => p.name),
      policeIndex
    });
  });

  socket.on('accuse', ({ suspectIndex }) => {
    if (!currentRoom) return;
    const room = rooms.get(currentRoom);
    if (!room) return;

    const policeIndex = room.assigned.indexOf('police');
    if (socket.id !== room.players[policeIndex]?.id) return;

    const roundScores = room.assigned.map(r => ROLE_SCORES[r]);

    if (room.assigned[suspectIndex] !== 'chour') {
      roundScores[policeIndex] = 0;
      const chIdx = room.assigned.indexOf('chour');
      roundScores[chIdx] = 100;
    }

    room.players.forEach((p, i) => {
      const prev = room.scores.get(p.name) || 0;
      room.scores.set(p.name, prev + roundScores[i]);
    });

    const totals = room.players.map(p => ({ name: p.name, score: room.scores.get(p.name) }));

    io.to(currentRoom).emit('roundResult', {
      suspectIndex,
      correct: room.assigned[suspectIndex] === 'chour',
      rolesRevealed: room.assigned,
      totals
    });

    if (room.round >= 7) {
      const max = Math.max(...totals.map(t => t.score));
      const winner = totals.find(t => t.score === max);
      io.to(currentRoom).emit('gameOver', {
        winner,
        totals,
        history: room.history
      });
    }
  });

  socket.on('resetGame', () => {
    if (!currentRoom) return;
    const room = rooms.get(currentRoom);
    if (!room || socket.id !== room.hostId) return;

    room.round = 0;
    room.assigned = [];
    room.scores = new Map(room.players.map(p => [p.name, 0]));
    room.history = [];
    io.to(currentRoom).emit('gameReset');
  });

  socket.on('disconnect', () => {
    if (!currentRoom) return;
    const room = rooms.get(currentRoom);
    if (!room) return;

    room.players = room.players.filter(p => p.id !== socket.id);
    if (room.players.length === 0) {
      rooms.delete(currentRoom);
      return;
    }

    if (room.hostId === socket.id) {
      room.hostId = room.players[0].id;
    }

    io.to(currentRoom).emit('roomState', {
      players: room.players.map(p => p.name),
      hostId: room.hostId,
      round: room.round
    });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Chour-Police server running on', PORT));
