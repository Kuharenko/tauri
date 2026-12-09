import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

// Режим `npm run mock`: інтерфейс на вигаданих даних без Rust-ядра (лише для розробки).
if (import.meta.env.MODE === "mock") await import("../mock/backend");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
