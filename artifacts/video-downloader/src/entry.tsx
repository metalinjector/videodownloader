import { createRoot } from "react-dom/client";
import { createElement } from "react";
import App from "./App";
import "./index.css";

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(createElement(App, null));
}
