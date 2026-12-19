import "dotenv/config";
import app from "./app.js";

const port =
  process.env.PORT === undefined || process.env.PORT === ""
    ? 3000
    : Number(process.env.PORT);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error("Invalid PORT value. Provide an integer between 1 and 65535.");
  process.exit(1);
}

const server = app.listen(port, () => {
  console.log(`Job Discovery API server is running on http://localhost:${port}`);
});

server.on("error", (error) => {
  console.error("Failed to start server:", error.message);
  process.exit(1);
});
