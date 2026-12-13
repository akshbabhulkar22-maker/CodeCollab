const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema({
  socketId: { type: String },
  username: { type: String, required: true, trim: true },
  text: { type: String, required: true, trim: true },
  timestamp: { type: Date, default: Date.now },
  time: { type: String },
});

const roomSchema = new mongoose.Schema({
  roomId: { type: String, required: true, unique: true, trim: true },
  code: {
    type: String,
    default: '// Start coding together!\nconsole.log("Hello, World!");',
  },
  language: { type: String, default: "javascript" },
  messages: [messageSchema],
});

module.exports = mongoose.model("Room", roomSchema);