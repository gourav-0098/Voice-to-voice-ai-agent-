import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

// Checkpoint 0: Entry point log
console.log("📍 [CHECKPOINT 0] Initializing Express app in backend/index.js...");

// Process-level error resilience to guard against Node 22 Undici parser assertion bug
process.on("uncaughtException", (err) => {
  if (err?.code === "ERR_ASSERTION" && err?.message?.includes("!this.paused")) {
    console.warn("⚠️ [UNDICI SILENCED ASSERTION]: Suppressed Node 22 Undici parser finish assertion:", err.message);
    return;
  }
  console.error("💥 [FATAL UNCAUGHT EXCEPTION]:", err);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  console.error("💥 [FATAL UNHANDLED REJECTION]:", reason?.message || reason);
  process.exit(1);
});

// Internal modules
import connectDB from "./config/db.js";
import authRouter from "./routes/auth.js";
import adminRouter from "./routes/admin.js";
import voiceRouter from "./routes/voice.js";
import {
  checkQdrantStartupHealth,
  getMemoryHealthStatus,
} from "./services/memoryService.js";
import { groqKeyManager } from "./services/groqKeyManager.js";
import {
  globalLimiter,
  authLimiter,
  sanitizeInput,
} from "./middleware/security.js";

// Load environment variables (for local dev)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

console.log("📍 [CHECKPOINT 1] Config loaded. Port:", process.env.PORT || 5000, "Vercel mode:", !!process.env.VERCEL);

const app = express();
app.set("trust proxy", 1);

// Production Secret Verification
if (!process.env.JWT_SECRET) {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    throw new Error("FATAL: JWT_SECRET environment variable is missing in production.");
  } else {
    console.warn("⚠️ [SECURITY WARNING] JWT_SECRET is not configured in environment variables.");
  }
}

// Request logging middleware (logs every single incoming request)
app.use((req, res, next) => {
  const start = Date.now();
  console.log(`➡️  [HTTP ${req.method}] ${req.url} - IP: ${req.ip || "unknown"}`);
  
  res.on("finish", () => {
    const duration = Date.now() - start;
    console.log(`⬅️  [HTTP ${req.method}] ${req.url} -> Status: ${res.statusCode} (${duration}ms)`);
  });
  next();
});

// 1. Database Connection Middleware (Safe for both Vercel Serverless and Local Dev; bypass on instant health checks)
app.use(async (req, res, next) => {
  if (req.path === "/" || req.path === "/health") {
    return next();
  }
  try {
    console.log(`📍 [CHECKPOINT DB] Checking database connection for ${req.method} ${req.url}...`);
    await connectDB();
    console.log(`✅ [CHECKPOINT DB] Database connected successfully!`);
  } catch (err) {
    console.error(`❌ [CHECKPOINT DB ERROR] Database connection notice:`, err.message);
  }
  next();
});

// 2. Native Security Headers
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  next();
});

// 3. CORS Configuration
const allowedOrigins = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://voice-to-voice-ai-agent-eta.vercel.app",
];

const vercelOriginPattern = /^https:\/\/voice-to-voice-ai-agent(-[a-z0-9-]+)?\.vercel\.app$/i;

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin) || vercelOriginPattern.test(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
  })
);

// 4. Payload size limits & Anti-DDoS (5mb for profile image uploads)
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true, limit: "5mb" }));
app.use(globalLimiter);
app.use(sanitizeInput);

// 5. Modular API Routes
console.log("📍 [CHECKPOINT 2] Mounting API routes (/api/auth, /api/admin, /api/voice)...");
app.use("/api/auth", authLimiter, authRouter);
app.use("/api/admin", adminRouter);
app.use("/api/voice", voiceRouter);

// Favicon handler
app.get("/favicon.ico", (req, res) => res.status(204).end());

function buildHealthPayload() {
  const memoryHealth = getMemoryHealthStatus();
  return {
    status: "online",
    service: "Chatly Voice AI Backend",
    environment: process.env.NODE_ENV || (process.env.VERCEL ? "production (vercel)" : "development"),
    memory: memoryHealth.status,
    memoryDetails: {
      status: memoryHealth.status,
      checkedAt: memoryHealth.checkedAt,
      ...(memoryHealth.reason ? { reason: memoryHealth.reason } : {}),
    },
    groqKeys: groqKeyManager.getKeySlotStatuses(),
    timestamp: new Date().toISOString(),
  };
}

// Health check endpoints
app.get("/", (req, res) => {
  console.log("📍 [CHECKPOINT HEALTH] Health check route '/' reached!");
  res.json(buildHealthPayload());
});

const MEMORY_HEALTH_TTL_MS = Math.max(30_000, Number(process.env.MEMORY_HEALTH_TTL_MS || 45_000));
let memoryHealthInFlight = null;

async function refreshMemoryHealthIfStale() {
  const current = getMemoryHealthStatus();
  const checkedAtMs = current.checkedAt ? Date.parse(current.checkedAt) : 0;
  const isStale = !checkedAtMs || Number.isNaN(checkedAtMs) || Date.now() - checkedAtMs >= MEMORY_HEALTH_TTL_MS;

  if (current.status !== "unknown" && !isStale) {
    return current;
  }

  if (!memoryHealthInFlight) {
    memoryHealthInFlight = checkQdrantStartupHealth({ timeoutMs: 2500 })
      .catch(() => {})
      .finally(() => {
        memoryHealthInFlight = null;
      });
  }
  await memoryHealthInFlight;
  return getMemoryHealthStatus();
}

app.get("/health", async (req, res) => {
  await refreshMemoryHealthIfStale();
  res.json(buildHealthPayload());
});

// 404 Handler
app.use((req, res) => {
  console.warn(`⚠️ [CHECKPOINT 404] Route not found: ${req.method} ${req.url}`);
  res.status(404).json({ error: `Endpoint ${req.url} not found` });
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error(`💥 [CHECKPOINT 500 CRITICAL ERROR]:`, err.message || err);
  if (err.message === "Not allowed by CORS") {
    return res.status(403).json({ error: "Access denied by CORS policy." });
  }
  res.status(500).json({
    error: "Internal server error",
    details: process.env.NODE_ENV === "development" ? err.message : undefined,
    timestamp: new Date().toISOString(),
  });
});

// 6. Server Initialization & WebSocket Attachment
const PORT = process.env.PORT || 5000;
if (!process.env.VERCEL) {
  import("http").then(({ default: http }) => {
    Promise.all([
      import("./services/voiceWebSocketService.js"),
      import("./services/geminiLiveWsHandler.js"),
      import("./services/scraperCronService.js"),
    ]).then(([{ setupVoiceWebSocket }, { setupGeminiLiveWebSocket }, { startScraperCron }]) => {
      const server = http.createServer(app);
      setupVoiceWebSocket(server);
      setupGeminiLiveWebSocket(server);

      server.listen(PORT, () => {
        console.log(`🚀 [CHECKPOINT SERVER] Chatly Backend running on port ${PORT}`);
        console.log(`⚡ [WEBSOCKET] Real-Time Voice WebSocket active on ws://localhost:${PORT}/ws/voice`);
        console.log(`⚡ [WEBSOCKET] Gemini Live WebSocket active on ws://localhost:${PORT}/ws/live`);
        // Start automated scraper cron (every 12 hours)
        startScraperCron(12);

        // Automate Embedder Daemon Lifecycle (starts Python daemon on port 5005 & cleans up on exit)
        import("./services/embedderLifecycle.js").then(({ ensureEmbedderDaemon }) => {
          ensureEmbedderDaemon().catch((e) => console.warn("⚠️ Embedder daemon startup notice:", e.message));
        });

        // Probe Qdrant memory startup health (no secrets logged)
        checkQdrantStartupHealth().catch(() => {});

        // Probe Gemini model/key access matrix at startup (no keys printed)
        Promise.all([
          import("./services/geminiKeyManager.js"),
          import("./services/aiService.js"),
        ]).then(([{ geminiKeyManager }, { GEMINI_CANDIDATE_MODELS }]) => {
          geminiKeyManager.probeModelKeyMatrix(GEMINI_CANDIDATE_MODELS).catch(() => {});
        });
      });
    });
  });
} else {
  console.log("☁️ [CHECKPOINT SERVER] Vercel Serverless environment detected. Exporting app handler.");
}

// Export default app for Vercel Serverless Function runtime
export default app;

