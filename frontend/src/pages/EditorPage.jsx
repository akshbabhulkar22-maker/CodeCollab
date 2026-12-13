import { useEffect, useState, useRef, useCallback } from "react";
import { useParams, useLocation, useNavigate } from "react-router-dom";
import Editor from "@monaco-editor/react";
import axios from "axios";
import { socket } from "../socket";
import ChatPanel from "../components/ChatPanel";

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:5000";

// All 10 supported programming languages with Monaco syntax keys & starter code
const LANGUAGES = {
  javascript: {
    label: "JavaScript (Node.js)",
    monaco: "javascript",
    starter: '// JavaScript (Node.js)\nconsole.log("Hello from JavaScript!");',
  },
  python: {
    label: "Python 3",
    monaco: "python",
    starter: '# Python 3\nprint("Hello from Python!")',
  },
  java: {
    label: "Java (OpenJDK)",
    monaco: "java",
    starter: '// Keep public class named Main\npublic class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from Java!");\n    }\n}',
  },
  cpp: {
    label: "C++ (GCC)",
    monaco: "cpp",
    starter: '#include <iostream>\nusing namespace std;\n\nint main() {\n    cout << "Hello from C++!" << endl;\n    return 0;\n}',
  },
  c: {
    label: "C (GCC)",
    monaco: "c",
    starter: '#include <stdio.h>\n\nint main() {\n    printf("Hello from C!\\n");\n    return 0;\n}',
  },
  typescript: {
    label: "TypeScript",
    monaco: "typescript",
    starter: 'const greeting: string = "Hello from TypeScript!";\nconsole.log(greeting);',
  },
  go: {
    label: "Go",
    monaco: "go",
    starter: 'package main\nimport "fmt"\n\nfunc main() {\n    fmt.Println("Hello from Go!")\n}',
  },
  rust: {
    label: "Rust",
    monaco: "rust",
    starter: 'fn main() {\n    println!("Hello from Rust!");\n}',
  },
  ruby: {
    label: "Ruby",
    monaco: "ruby",
    starter: 'puts "Hello from Ruby!"',
  },
  php: {
    label: "PHP",
    monaco: "php",
    starter: '<?php\necho "Hello from PHP!\\n";',
  },
};

export default function EditorPage() {
  const { roomId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const [enteredUsername, setEnteredUsername] = useState(
    () => sessionStorage.getItem("codecollab_username") || ""
  );
  const username = location.state?.username?.trim() || enteredUsername;
  const [nameInput, setNameInput] = useState("");
  const [language, setLanguage] = useState("javascript");
  const [stdin, setStdin] = useState("");
  const [output, setOutput] = useState("");
  const [isError, setIsError] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [users, setUsers] = useState([]);
  const [messages, setMessages] = useState([]);
  const [copied, setCopied] = useState(false);
  const [currentSocketId, setCurrentSocketId] = useState("");
  const [roomError, setRoomError] = useState("");

  const editorRef = useRef(null);
  const codeRef = useRef(LANGUAGES.javascript.starter);
  const pendingCodeRef = useRef(null);
  const isApplyingRemoteRef = useRef(false);
  const copyTimeoutRef = useRef(null);

  // Persist username to sessionStorage for page refreshes
  useEffect(() => {
    if (username) {
      sessionStorage.setItem("codecollab_username", username);
    }
  }, [username]);

  // Cleanup copy indicator timeout on unmount
  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  // Apply remote code via minimal range diff so cursor/selection stays intact
  const applyRemoteCode = useCallback((nextCode) => {
    if (typeof nextCode !== "string") return;
    codeRef.current = nextCode;

    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) {
      pendingCodeRef.current = nextCode;
      return;
    }

    const currentCode = model.getValue();
    if (currentCode === nextCode) return;

    let start = 0;
    const minLen = Math.min(currentCode.length, nextCode.length);
    while (start < minLen && currentCode[start] === nextCode[start]) {
      start++;
    }

    let oldEnd = currentCode.length;
    let newEnd = nextCode.length;
    while (
      oldEnd > start &&
      newEnd > start &&
      currentCode[oldEnd - 1] === nextCode[newEnd - 1]
    ) {
      oldEnd--;
      newEnd--;
    }

    const startPos = model.getPositionAt(start);
    const endPos = model.getPositionAt(oldEnd);
    const replacementText = nextCode.slice(start, newEnd);

    isApplyingRemoteRef.current = true;
    try {
      model.applyEdits([
        {
          range: {
            startLineNumber: startPos.lineNumber,
            startColumn: startPos.column,
            endLineNumber: endPos.lineNumber,
            endColumn: endPos.column,
          },
          text: replacementText,
          forceMoveMarkers: true,
        },
      ]);
    } finally {
      isApplyingRemoteRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!username) return;

    const handleConnect = () => {
      setCurrentSocketId(socket.id || "");
      setRoomError("");
      socket.emit("join_room", { roomId, username });
    };

    const handleLoadRoomState = (state) => {
      const validLang = LANGUAGES[state?.language] ? state.language : "javascript";
      setLanguage(validLang);
      if (typeof state?.code === "string") {
        applyRemoteCode(state.code);
      }
      setMessages(Array.isArray(state?.messages) ? state.messages : []);
    };

    const handleCodeUpdate = (incomingCode) => {
      applyRemoteCode(incomingCode);
    };

    const handleLanguageUpdate = ({ language: newLang, starterCode }) => {
      const validLang = LANGUAGES[newLang] ? newLang : "javascript";
      setLanguage(validLang);
      applyRemoteCode(
        typeof starterCode === "string"
          ? starterCode
          : LANGUAGES[validLang].starter
      );
    };

    const handleRoomUsers = (activeUsers) => {
      setUsers(Array.isArray(activeUsers) ? activeUsers : []);
    };

    const handleRoomError = (message) => {
      setRoomError(message || "An unexpected room error occurred.");
    };

    socket.on("connect", handleConnect);
    socket.on("load_room_state", handleLoadRoomState);
    socket.on("code_update", handleCodeUpdate);
    socket.on("language_update", handleLanguageUpdate);
    socket.on("room_users", handleRoomUsers);
    socket.on("room_error", handleRoomError);

    if (socket.connected) {
      handleConnect();
    } else {
      socket.connect();
    }

    return () => {
      socket.off("connect", handleConnect);
      socket.off("load_room_state", handleLoadRoomState);
      socket.off("code_update", handleCodeUpdate);
      socket.off("language_update", handleLanguageUpdate);
      socket.off("room_users", handleRoomUsers);
      socket.off("room_error", handleRoomError);
      socket.disconnect();
    };
  }, [roomId, username, applyRemoteCode]);

  const handleJoinDirect = (e) => {
    e.preventDefault();
    const cleanName = nameInput.trim();
    if (!cleanName) return;
    sessionStorage.setItem("codecollab_username", cleanName);
    setEnteredUsername(cleanName);
  };

  // Prompt inline if someone opens /editor/:roomId directly or refreshes without session username
  if (!username) {
    return (
      <div style={styles.promptContainer}>
        <form onSubmit={handleJoinDirect} style={styles.promptCard}>
          <h2 style={{ marginBottom: "8px", fontSize: "22px" }}>
            Join Room {roomId}
          </h2>
          <p style={{ marginBottom: "16px", fontSize: "13px", color: "#94a3b8" }}>
            Enter your display name to join this coding session
          </p>
          <input
            type="text"
            placeholder="Your Display Name"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            maxLength={40}
            style={styles.promptInput}
            required
            autoFocus
          />
          <button type="submit" style={styles.promptJoinBtn}>
            Enter Room
          </button>
          <button
            type="button"
            onClick={() => navigate("/")}
            style={styles.promptBackBtn}
          >
            Back to Home
          </button>
        </form>
      </div>
    );
  }

  const handleEditorDidMount = (editor) => {
    editorRef.current = editor;
    if (pendingCodeRef.current !== null) {
      const queued = pendingCodeRef.current;
      pendingCodeRef.current = null;
      applyRemoteCode(queued);
    }
  };

  // Triggered whenever user types in Monaco Editor
  const handleCodeChange = (newValue) => {
    if (typeof newValue !== "string") return;
    codeRef.current = newValue;

    if (isApplyingRemoteRef.current) {
      return;
    }

    socket.emit("code_change", { roomId, code: newValue });
  };

  // Triggered when user selects a new language from dropdown
  const handleLanguageChange = (e) => {
    const newLang = e.target.value;
    if (!LANGUAGES[newLang] || newLang === language) return;

    const currentCode = editorRef.current?.getValue() ?? codeRef.current;
    const currentStarter = LANGUAGES[language]?.starter ?? "";
    if (
      currentCode.trim() &&
      currentCode !== currentStarter &&
      !window.confirm(
        "Switching language will reset the editor to the new starter code for everyone in the room. Continue?"
      )
    ) {
      return;
    }

    const starterCode = LANGUAGES[newLang].starter;
    setLanguage(newLang);
    applyRemoteCode(starterCode);

    socket.emit("language_change", {
      roomId,
      language: newLang,
      starterCode,
    });
  };

  // Sends code + stdin to backend compiler endpoint
  const runCode = async () => {
    setIsRunning(true);
    setIsError(false);
    setOutput("Compiling and running...");

    const currentCode = editorRef.current?.getValue() ?? codeRef.current;

    try {
      const { data } = await axios.post(`${BACKEND_URL}/api/execute`, {
        language,
        code: currentCode,
        stdin,
      });
      setOutput(data.output);
      setIsError(data.isError);
    } catch (error) {
      setOutput(
        error.response?.data?.output ||
          "Failed to reach compiler server. Check backend connection."
      );
      setIsError(true);
    } finally {
      setIsRunning(false);
    }
  };

  const copyRoomId = async () => {
    try {
      await navigator.clipboard.writeText(roomId);
      setCopied(true);
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
      copyTimeoutRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setRoomError("Could not copy Room ID to clipboard.");
    }
  };

  return (
    <div style={styles.layout}>
      {/* Left Sidebar: Room Controls & Active Users */}
      <aside style={styles.sidebar}>
        <div>
          <h3 style={{ fontSize: "16px", marginBottom: "4px" }}>CodeCollab</h3>
          <p style={{ fontSize: "12px", color: "#94a3b8", marginBottom: "12px" }}>
            Room ID: <strong style={{ color: "#fff" }}>{roomId}</strong>
          </p>

          <button onClick={copyRoomId} style={styles.copyBtn}>
            {copied ? "✓ Copied!" : "Copy Room ID"}
          </button>

          {roomError && <p style={styles.errorBanner}>{roomError}</p>}

          <h4 style={styles.sectionHeading}>
            Connected ({users.length})
          </h4>
          <ul style={{ listStyle: "none", padding: 0 }}>
            {users.map((u) => (
              <li key={u.socketId} style={styles.userItem}>
                <span style={{ color: "#4ade80", marginRight: "6px" }}>●</span>
                {u.username} {u.socketId === currentSocketId ? "(You)" : ""}
              </li>
            ))}
          </ul>
        </div>

        <button onClick={() => navigate("/")} style={styles.leaveBtn}>
          Leave Room
        </button>
      </aside>

      {/* Center Panel: Language Selector, Monaco Editor & Input/Output Console */}
      <main style={styles.main}>
        <div style={styles.toolbar}>
          <select
            value={language}
            onChange={handleLanguageChange}
            style={styles.select}
          >
            {Object.entries(LANGUAGES).map(([key, lang]) => (
              <option key={key} value={key}>
                {lang.label}
              </option>
            ))}
          </select>

          <button onClick={runCode} disabled={isRunning} style={styles.runBtn}>
            {isRunning ? "Running..." : "▶ Run Code"}
          </button>
        </div>

        <div style={{ flex: 1, minHeight: 0 }}>
          <Editor
            height="100%"
            theme="vs-dark"
            language={LANGUAGES[language]?.monaco || "plaintext"}
            defaultValue={LANGUAGES.javascript.starter}
            onMount={handleEditorDidMount}
            onChange={handleCodeChange}
            options={{
              fontSize: 15,
              minimap: { enabled: false },
              automaticLayout: true,
              scrollBeyondLastLine: false,
            }}
          />
        </div>

        <div style={styles.ioContainer}>
          <div style={styles.stdinBox}>
            <strong style={{ fontSize: "12px", color: "#94a3b8" }}>
              Program Input (stdin):
            </strong>
            <textarea
              value={stdin}
              onChange={(e) => setStdin(e.target.value)}
              placeholder="Enter input values before running..."
              style={styles.textarea}
            />
          </div>

          <div style={styles.consoleBox}>
            <strong style={{ fontSize: "12px", color: "#94a3b8" }}>
              Terminal Output:
            </strong>
            <pre
              style={{
                marginTop: "6px",
                whiteSpace: "pre-wrap",
                fontSize: "13px",
                color: isError ? "#f87171" : "#4ade80",
              }}
            >
              {output}
            </pre>
          </div>
        </div>
      </main>

      {/* Right Panel: Real-Time Room Chat */}
      <aside style={{ height: "100vh" }}>
        <ChatPanel
          roomId={roomId}
          username={username}
          currentSocketId={currentSocketId}
          messages={messages}
          setMessages={setMessages}
        />
      </aside>
    </div>
  );
}

const styles = {
  promptContainer: {
    display: "flex",
    height: "100vh",
    justifyContent: "center",
    alignItems: "center",
    background: "#0f172a",
    color: "#f8fafc",
  },
  promptCard: {
    display: "flex",
    flexDirection: "column",
    width: "360px",
    padding: "28px",
    borderRadius: "12px",
    background: "#1e293b",
    boxShadow: "0 10px 25px rgba(0, 0, 0, 0.4)",
  },
  promptInput: {
    marginBottom: "12px",
    padding: "12px",
    borderRadius: "6px",
    border: "1px solid #334155",
    background: "#0f172a",
    color: "#ffffff",
    fontSize: "14px",
  },
  promptJoinBtn: {
    padding: "11px",
    borderRadius: "6px",
    border: "none",
    background: "#22c55e",
    color: "#052e16",
    fontWeight: "bold",
    fontSize: "14px",
    cursor: "pointer",
  },
  promptBackBtn: {
    marginTop: "10px",
    padding: "9px",
    borderRadius: "6px",
    border: "1px solid #334155",
    background: "transparent",
    color: "#cbd5e1",
    fontSize: "13px",
    cursor: "pointer",
  },
  errorBanner: {
    marginTop: "12px",
    padding: "8px",
    borderRadius: "6px",
    background: "rgba(239, 68, 68, 0.15)",
    border: "1px solid #ef4444",
    color: "#fca5a5",
    fontSize: "12px",
  },
  layout: {
    display: "grid",
    gridTemplateColumns: "220px 1fr 310px",
    height: "100vh",
    background: "#0f172a",
    color: "#f8fafc",
  },
  sidebar: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    padding: "16px",
    background: "#1e293b",
    borderRight: "1px solid #334155",
  },
  copyBtn: {
    width: "100%",
    padding: "8px",
    background: "#334155",
    color: "#ffffff",
    border: "none",
    borderRadius: "6px",
    fontWeight: "bold",
    cursor: "pointer",
  },
  sectionHeading: {
    marginTop: "24px",
    marginBottom: "10px",
    fontSize: "12px",
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    color: "#94a3b8",
  },
  userItem: {
    padding: "5px 0",
    fontSize: "14px",
    color: "#e2e8f0",
  },
  leaveBtn: {
    width: "100%",
    padding: "9px",
    background: "#ef4444",
    color: "#ffffff",
    border: "none",
    borderRadius: "6px",
    fontWeight: "bold",
    cursor: "pointer",
  },
  main: {
    display: "flex",
    flexDirection: "column",
    height: "100vh",
    minWidth: 0,
  },
  toolbar: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "10px 16px",
    background: "#1e293b",
    borderBottom: "1px solid #334155",
  },
  select: {
    padding: "7px 12px",
    borderRadius: "6px",
    background: "#0f172a",
    color: "#ffffff",
    border: "1px solid #334155",
    fontSize: "14px",
  },
  runBtn: {
    padding: "8px 18px",
    background: "#22c55e",
    color: "#052e16",
    fontWeight: "bold",
    border: "none",
    borderRadius: "6px",
    cursor: "pointer",
  },
  ioContainer: {
    display: "grid",
    gridTemplateColumns: "1fr 2fr",
    height: "190px",
    background: "#020617",
    borderTop: "1px solid #334155",
  },
  stdinBox: {
    display: "flex",
    flexDirection: "column",
    padding: "10px",
    borderRight: "1px solid #334155",
  },
  textarea: {
    flex: 1,
    marginTop: "6px",
    background: "#0f172a",
    color: "#ffffff",
    border: "1px solid #334155",
    borderRadius: "4px",
    padding: "8px",
    resize: "none",
    fontFamily: "monospace",
    fontSize: "13px",
  },
  consoleBox: {
    padding: "10px",
    overflowY: "auto",
    fontFamily: "monospace",
  },
};