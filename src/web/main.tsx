import "./zod-setup.ts";
import { createRoot } from "react-dom/client";
import { App, startPage } from "./app.tsx";
import "./styles.css";

startPage(location);
createRoot(document.getElementById("root")!).render(<App />);
