import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import TrayPanel from "./components/TrayPanel";
import "./styles/tokens.css";
import "./styles/base.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {new URLSearchParams(location.search).has("tray") ? <TrayPanel /> : <App />}
  </React.StrictMode>,
);
