import { useState, useEffect, useRef } from "react";
import { socket } from "../socket";

function formatMessageTime(msg) {
  if (msg.timestamp) {
    const date = new Date(msg.timestamp);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
    }
  }
  return msg.time || "";
}

export default function ChatPanel({
  roomId,
  username,
  currentSocketId,
  messages,
  setMessages,
}) {
  const [text, setText] = useState("");
  const bottomRef = useRef(null);

  // 1. Listen for incoming messages from the server
  useEffect(() => {
    const handleReceiveMessage = (incomingMsg) => {
      setMessages((prevMessages) => [...prevMessages, incomingMsg]);
    };

    socket.on("receive_message", handleReceiveMessage);

    // Cleanup only this handler when component unmounts
    return () => {
      socket.off("receive_message", handleReceiveMessage);
    };
  }, [setMessages]);

  // 2. Auto-scroll to the latest message whenever messages update
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // 3. Emit message to the server when user submits form
  const sendMessage = (e) => {
    e.preventDefault();
    if (!text.trim()) return;

    socket.emit("send_message", {
      roomId,
      text: text.trim(),
    });

    setText(""); // Clear input box immediately
  };

  return (
    <div style={styles.chatContainer}>
      <div style={styles.header}>Room Chat</div>

      <div style={styles.messageList}>
        {messages.length === 0 ? (
          <p style={styles.emptyText}>No messages yet. Say hello!</p>
        ) : (
          messages.map((msg, index) => {
            const isMe = msg.socketId
              ? msg.socketId === currentSocketId
              : msg.username === username;
            const messageKey =
              msg._id || `${msg.timestamp || msg.time || "msg"}-${index}`;

            return (
              <div
                key={messageKey}
                style={{
                  ...styles.messageBubble,
                  alignSelf: isMe ? "flex-end" : "flex-start",
                  background: isMe ? "#1d4ed8" : "#0f172a",
                }}
              >
                <div style={styles.meta}>
                  <strong style={{ color: isMe ? "#bfdbfe" : "#38bdf8" }}>
                    {isMe ? "You" : msg.username}
                  </strong>
                  <span style={{ marginLeft: "8px" }}>
                    {formatMessageTime(msg)}
                  </span>
                </div>
                <div style={styles.messageText}>{msg.text}</div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={sendMessage} style={styles.inputForm}>
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Message teammates..."
          maxLength={2000}
          style={styles.input}
        />
        <button type="submit" style={styles.sendBtn}>
          Send
        </button>
      </form>
    </div>
  );
}

const styles = {
  chatContainer: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    background: "#1e293b",
    borderLeft: "1px solid #334155",
  },
  header: {
    padding: "14px 16px",
    fontWeight: "bold",
    fontSize: "15px",
    borderBottom: "1px solid #334155",
    background: "#1e293b",
  },
  messageList: {
    flex: 1,
    overflowY: "auto",
    padding: "12px",
    display: "flex",
    flexDirection: "column",
    gap: "10px",
  },
  emptyText: {
    color: "#64748b",
    fontSize: "13px",
    textAlign: "center",
    marginTop: "20px",
  },
  messageBubble: {
    maxWidth: "85%",
    padding: "8px 12px",
    borderRadius: "8px",
    fontSize: "14px",
    wordBreak: "break-word",
  },
  meta: {
    display: "flex",
    justifyContent: "space-between",
    fontSize: "11px",
    color: "#cbd5e1",
    marginBottom: "4px",
  },
  messageText: {
    lineHeight: "1.4",
    color: "#f8fafc",
  },
  inputForm: {
    display: "flex",
    padding: "10px",
    borderTop: "1px solid #334155",
    gap: "6px",
  },
  input: {
    flex: 1,
    padding: "9px 10px",
    borderRadius: "6px",
    border: "1px solid #334155",
    background: "#0f172a",
    color: "#ffffff",
    fontSize: "13px",
  },
  sendBtn: {
    padding: "9px 14px",
    background: "#3b82f6",
    color: "#ffffff",
    fontWeight: "bold",
    border: "none",
    borderRadius: "6px",
    cursor: "pointer",
  },
};