import { createApp } from "./app.js";

createApp().listen(process.env.PORT ?? 3998, "127.0.0.1");
