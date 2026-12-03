import React from "react";
import ReactDOM from "react-dom/client";
import Spotlight from "./Spotlight";
import "./App.css";

ReactDOM.createRoot(
  document.getElementById("spotlight-root") as HTMLElement,
).render(
  <React.StrictMode>
    <Spotlight />
  </React.StrictMode>,
);
