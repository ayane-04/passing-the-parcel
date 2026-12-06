import { render } from "preact";
import { App } from "./app.tsx";
import { link } from "./store.ts";
import "./styles.css";

render(<App />, document.getElementById("app") as HTMLElement);
link.connect();
