import "./zod-setup.ts";
import { createRoot } from "react-dom/client";
import { App, startPage } from "./app.tsx";
import "./styles.css";

startPage(location.pathname);
createRoot(document.getElementById("root")!).render(<App />);
