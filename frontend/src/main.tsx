import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import "./typography.css";
import "./style.css";
import "./edges.css";
import "./workspace.css";
import "./preferences.css";

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
