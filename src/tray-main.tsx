import React from "react";
import ReactDOM from "react-dom/client";
import TrayMenu from "./TrayMenu";
import "./App.css";

ReactDOM.createRoot(document.getElementById("tray-root") as HTMLElement).render(
  <React.StrictMode>
    <TrayMenu />
  </React.StrictMode>,
);
