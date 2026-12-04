import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./fonts.css";
import "./styles.css";
import { DialogProvider } from "./ui";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode><DialogProvider><App /></DialogProvider></React.StrictMode>,
);
