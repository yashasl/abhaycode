import { createApp } from "./app.js";

createApp().listen(3999, "127.0.0.1", () => {
  console.log("Vulnerable sample app on http://127.0.0.1:3999. Do not deploy.");
});
