import React from "react";
import ReactDOM from "react-dom/client";
import "../shared/i18n";
import "../index.css";
import { OverlayApp } from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <OverlayApp />
  </React.StrictMode>,
);
