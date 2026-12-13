const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const mongoose = require("mongoose");
const cors = require("cors");
const axios = require("axios");
const Room = require("./models/Room");

const allowedOrigins = process.env.CLIENT_URL
  ? process.env.CLIENT_URL.split(",")
      .map((origin) => origin.trim().replace(/\/+$/, ""))
      .filter(Boolean)
  : ["http://localhost:5173"];

const corsOptions = {
  origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
};

const app = express();
app.set("trust proxy", 1);
app.use(cors(corsOptions));
app.use(express.json({ limit: "256kb" }));

// Wrap Express inside a raw Node HTTP server so Socket.IO can share the same port
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    ...corsOptions,
    methods: ["GET", "POST"],
  },
});

// 1. Connect to MongoDB Atlas
console.log("Loaded MONGO_URI:", process.env.MONGO_URI ? "YES" : "UNDEFINED (Check .env location!)");

mongoose
  .connect(process.env.MONGO_URI, {
    serverSelectionTimeoutMS: 5000,
  })
  .then(() => console.log("MongoDB Connected"))
  .catch((err) => {
    console.error("MongoDB Exact Error:", err.message);
  });

// Health check route (useful when deploying to Render later)
app.get("/", (req, res) => {
  res.send("Real-Time Code Editor Backend is running.");
});

// OnlineCompiler.io Native Compiler IDs (All 10 Languages)
const COMPILER_MAP = {
  javascript: "nodejs-24",
  python: "python-3.14",
  java: "openjdk-25",
  cpp: "g++-15",
  c: "gcc-15",
  typescript: "typescript-deno",
  go: "go-1.26",
  rust: "rust-1.93",
  ruby: "ruby-4.0",
  php: "php-8.5",
};

const MAX_CODE_LENGTH = 200_000;
const MAX_MESSAGE_LENGTH = 2_000;
const CODE_SAVE_DEBOUNCE_MS = 500;

// Track active users and pending code writes safely using Maps (avoids prototype key collisions)
const roomUsers = new Map();
const roomStateCache = new Map();

function isNonEmptyString(value, maxLength) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxLength
  );
}

async function flushRoomCodeSave(roomId) {
  const cached = roomStateCache.get(roomId);
  if (!cached) return;

  if (cached.timer) {
    clearTimeout(cached.timer);
    cached.timer = null;
  }

  if (cached.dirty && typeof cached.code === "string") {
    cached.dirty = false;
    await Room.findOneAndUpdate({ roomId }, { code: cached.code });
  }

  if (!roomUsers.has(roomId)) {
    roomStateCache.delete(roomId);
  }
}

function scheduleRoomCodeSave(roomId, code) {
  const existing = roomStateCache.get(roomId) || {};
  if (existing.timer) {
    clearTimeout(existing.timer);
  }

  const entry = {
    ...existing,
    code,
    dirty: true,
    timer: setTimeout(async () => {
      try {
        await flushRoomCodeSave(roomId);
      } catch (err) {
        console.error(`Failed to persist code for room ${roomId}:`, err.message);
      }
    }, CODE_SAVE_DEBOUNCE_MS),
  };

  roomStateCache.set(roomId, entry);
}

function removeUserFromRoom(socket, roomId) {
  const users = roomUsers.get(roomId);
  if (!users) return;

  const remaining = users.filter((user) => user.socketId !== socket.id);
  if (remaining.length === 0) {
    roomUsers.delete(roomId);
    flushRoomCodeSave(roomId).catch((err) => {
      console.error(`Failed to flush room ${roomId} on empty:`, err.message);
    });
  } else {
    roomUsers.set(roomId, remaining);
    io.to(roomId).emit("room_users", remaining);
  }
}

// 2. Socket.IO Real-Time Collaboration Events
io.on("connection", (socket) => {
  console.log(`User connected: ${socket.id}`);

  // Event A: User joins a specific room
  socket.on("join_room", async (payload = {}) => {
    try {
      const { roomId, username } = payload;
      if (!isNonEmptyString(roomId, 64) || !isNonEmptyString(username, 40)) {
        socket.emit("room_error", "Invalid room ID or username.");
        return;
      }

      const cleanRoomId = roomId.trim();
      const cleanUsername = username.trim();

      // Leave previous room if this socket switches rooms
      if (socket.data.roomId && socket.data.roomId !== cleanRoomId) {
        socket.leave(socket.data.roomId);
        removeUserFromRoom(socket, socket.data.roomId);
      }

      socket.join(cleanRoomId);
      socket.data.roomId = cleanRoomId;
      socket.data.username = cleanUsername;

      // Atomically load or create room to prevent duplicate-key race conditions
      const room = await Room.findOneAndUpdate(
        { roomId: cleanRoomId },
        { $setOnInsert: { roomId: cleanRoomId } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      );

      // Deduplicate by socket.id before adding user
      const currentUsers = roomUsers.get(cleanRoomId) || [];
      const updatedUsers = [
        ...currentUsers.filter((user) => user.socketId !== socket.id),
        { socketId: socket.id, username: cleanUsername },
      ];
      roomUsers.set(cleanRoomId, updatedUsers);

      // Prefer unsaved in-memory edits/language if another active user is editing
      const cachedState = roomStateCache.get(cleanRoomId);
      socket.emit("load_room_state", {
        code: cachedState?.code ?? room.code,
        language: cachedState?.language ?? room.language ?? "javascript",
        messages: room.messages || [],
      });

      io.to(cleanRoomId).emit("room_users", updatedUsers);
    } catch (err) {
      console.error("join_room error:", err.message);
      socket.emit("room_error", "Failed to join room. Please try again.");
    }
  });

  // Event B: Sync code typing
  socket.on("code_change", (payload = {}) => {
    try {
      const { roomId, code } = payload;
      if (
        !socket.data.roomId ||
        roomId !== socket.data.roomId ||
        typeof code !== "string" ||
        code.length > MAX_CODE_LENGTH
      ) {
        return;
      }

      socket.to(roomId).emit("code_update", code);
      scheduleRoomCodeSave(roomId, code);
    } catch (err) {
      console.error("code_change error:", err.message);
    }
  });

  // Event C: Sync programming language switch
  socket.on("language_change", async (payload = {}) => {
    try {
      const { roomId, language, starterCode } = payload;
      if (
        !socket.data.roomId ||
        roomId !== socket.data.roomId ||
        !COMPILER_MAP[language] ||
        typeof starterCode !== "string" ||
        starterCode.length > MAX_CODE_LENGTH
      ) {
        return;
      }

      // Cancel any pending debounced code write so stale code doesn't overwrite starterCode
      const cached = roomStateCache.get(roomId);
      if (cached?.timer) {
        clearTimeout(cached.timer);
      }
      roomStateCache.set(roomId, {
        code: starterCode,
        language,
        dirty: false,
        timer: null,
      });

      socket.to(roomId).emit("language_update", { language, starterCode });
      await Room.findOneAndUpdate({ roomId }, { language, code: starterCode });
    } catch (err) {
      console.error("language_change error:", err.message);
      socket.emit("room_error", "Failed to update language.");
    }
  });

  // Event D: Sync room chat messages
  socket.on("send_message", async (payload = {}) => {
    try {
      const { roomId, text } = payload;
      if (
        !socket.data.roomId ||
        roomId !== socket.data.roomId ||
        !isNonEmptyString(text, MAX_MESSAGE_LENGTH)
      ) {
        return;
      }

      const messageData = {
        socketId: socket.id,
        username: socket.data.username,
        text: text.trim(),
        timestamp: new Date(),
      };

      const updatedRoom = await Room.findOneAndUpdate(
        { roomId },
        { $push: { messages: { $each: [messageData], $slice: -200 } } },
        { returnDocument: "after" }
      );

      if (!updatedRoom) {
        socket.emit("room_error", "Room not found.");
        return;
      }

      const savedMessage =
        updatedRoom.messages[updatedRoom.messages.length - 1] || messageData;
      io.to(roomId).emit("receive_message", savedMessage);
    } catch (err) {
      console.error("send_message error:", err.message);
      socket.emit("room_error", "Failed to send message.");
    }
  });

  // Event E: User closes tab or disconnects
  socket.on("disconnecting", () => {
    for (const roomId of socket.rooms) {
      if (roomId !== socket.id) {
        removeUserFromRoom(socket, roomId);
      }
    }
  });
});

// Simple per-IP sliding-window rate limiter for /api/execute
const EXECUTE_RATE_WINDOW_MS = 60_000;
const EXECUTE_RATE_MAX_REQUESTS = 20;
const executeRateLimits = new Map();

function checkExecuteRateLimit(ip) {
  const now = Date.now();
  const timestamps = (executeRateLimits.get(ip) || []).filter(
    (ts) => now - ts < EXECUTE_RATE_WINDOW_MS
  );

  if (timestamps.length >= EXECUTE_RATE_MAX_REQUESTS) {
    executeRateLimits.set(ip, timestamps);
    return false;
  }

  timestamps.push(now);
  executeRateLimits.set(ip, timestamps);

  if (executeRateLimits.size > 1000) {
    for (const [key, list] of executeRateLimits.entries()) {
      if (list.every((ts) => now - ts >= EXECUTE_RATE_WINDOW_MS)) {
        executeRateLimits.delete(key);
      }
    }
  }

  return true;
}

app.post("/api/execute", async (req, res) => {
  const clientIp = req.ip || req.socket?.remoteAddress || "unknown";
  if (!checkExecuteRateLimit(clientIp)) {
    return res.status(429).json({
      output: "Too many execution requests. Please wait a minute and try again.",
      isError: true,
    });
  }

  const { language, code, stdin } = req.body || {};
  const compiler = COMPILER_MAP[language];

  if (!compiler) {
    return res
      .status(400)
      .json({ output: "Unsupported programming language.", isError: true });
  }

  if (typeof code !== "string" || !code.trim()) {
    return res
      .status(400)
      .json({ output: "Please provide code to execute.", isError: true });
  }

  if (code.length > MAX_CODE_LENGTH) {
    return res
      .status(413)
      .json({ output: "Code exceeds maximum allowed length.", isError: true });
  }

  if (stdin !== undefined && typeof stdin !== "string") {
    return res
      .status(400)
      .json({ output: "Invalid stdin format.", isError: true });
  }

  const compilerApiUrl =
    process.env.COMPILER_API_URL ||
    "https://api.onlinecompiler.io/api/run-code-sync/";

  if (!process.env.COMPILER_API_KEY) {
    return res.status(503).json({
      output: "Compiler service is not configured on the server.",
      isError: true,
    });
  }

  try {
    const response = await axios.post(
      compilerApiUrl,
      {
        compiler,
        code,
        input: stdin || "",
      },
      {
        timeout: 15000,
        headers: {
          "Content-Type": "application/json",
          Authorization: process.env.COMPILER_API_KEY,
        },
      }
    );

    const { output, error, status, exit_code, signal } = response.data || {};
    const combinedOutput = [output, error].filter(Boolean).join("\n");
    const hasNonZeroExit =
      typeof exit_code === "number" && exit_code !== 0;

    res.json({
      output: combinedOutput || "Program finished with no output.",
      status,
      isError: Boolean(error) || hasNonZeroExit || Boolean(signal),
    });
  } catch (error) {
    console.error(
      "Compiler Error:",
      error.response?.status,
      error.response?.data || error.message
    );
    const statusCode = error.code === "ECONNABORTED" ? 504 : 500;
    res.status(statusCode).json({
      output:
        error.code === "ECONNABORTED"
          ? "Code execution timed out."
          : error.response?.data?.detail ||
            error.response?.data?.message ||
            "Compiler server error.",
      isError: true,
    });
  }
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));