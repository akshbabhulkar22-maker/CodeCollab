import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { v4 as uuidv4 } from "uuid";

export default function Home() {
  const [roomId, setRoomId] = useState("");
  const [username, setUsername] = useState("");
  const navigate = useNavigate();

  // Generates a 12-character unique Room ID
  const createNewRoom = (e) => {
    e.preventDefault();
    const id = uuidv4().replace(/-/g, "").slice(0, 12);
    setRoomId(id);
  };

  // Validates inputs and navigates to the Editor Room
  const joinRoom = (e) => {
    e.preventDefault();
    const cleanRoomId = roomId.trim();
    const cleanUsername = username.trim();
    if (!cleanRoomId || !cleanUsername) {
      alert("Please enter both a Room ID and your Name.");
      return;
    }

    sessionStorage.setItem("codecollab_username", cleanUsername);
    navigate(`/editor/${encodeURIComponent(cleanRoomId)}`, {
      state: {
        username: cleanUsername,
      },
    });
  };

  return (
    <div style={styles.container}>
      <form onSubmit={joinRoom} style={styles.card}>
        <h2 style={styles.title}>CodeCollab Studio</h2>
        <p style={styles.subtitle}>
          Enter a Room ID and your name to start coding & chatting live
        </p>

        <input
          type="text"
          placeholder="Room ID (e.g., a1b2c3d4)"
          value={roomId}
          onChange={(e) => setRoomId(e.target.value)}
          style={styles.input}
          required
        />

        <input
          type="text"
          placeholder="Your Display Name"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          style={styles.input}
          required
        />

        <button type="submit" style={styles.joinBtn}>
          Join Room
        </button>

        <p style={styles.footerText}>
          Need a new room?{" "}
          <a href="#generate" onClick={createNewRoom} style={styles.link}>
            Generate Room ID
          </a>
        </p>
      </form>
    </div>
  );
}

const styles = {
  container: {
    display: "flex",
    height: "100vh",
    justifyContent: "center",
    alignItems: "center",
    background: "#0f172a",
    color: "#f8fafc",
  },
  card: {
    display: "flex",
    flexDirection: "column",
    width: "380px",
    padding: "32px",
    borderRadius: "12px",
    background: "#1e293b",
    boxShadow: "0 10px 25px rgba(0, 0, 0, 0.4)",
  },
  title: {
    marginBottom: "6px",
    fontSize: "24px",
  },
  subtitle: {
    marginBottom: "20px",
    fontSize: "13px",
    color: "#94a3b8",
  },
  input: {
    marginBottom: "12px",
    padding: "12px",
    borderRadius: "6px",
    border: "1px solid #334155",
    background: "#0f172a",
    color: "#ffffff",
    fontSize: "14px",
  },
  joinBtn: {
    marginTop: "6px",
    padding: "12px",
    borderRadius: "6px",
    border: "none",
    background: "#22c55e",
    color: "#052e16",
    fontWeight: "bold",
    fontSize: "15px",
    cursor: "pointer",
  },
  footerText: {
    marginTop: "16px",
    fontSize: "13px",
    textAlign: "center",
    color: "#cbd5e1",
  },
  link: {
    color: "#4ade80",
    fontWeight: "bold",
    textDecoration: "none",
  },
};