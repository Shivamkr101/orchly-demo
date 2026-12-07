import { Inngest } from "inngest";
import { errorTrackingMiddleware } from "./error-middleware";
import { heartbeatMiddleware } from "./heartbeat-middleware";

// Placeholder keys only for local development against the Inngest dev server. In production a
// missing key stays undefined so the SDK refuses (unsigned requests are never accepted, and sends
// fail loudly) instead of running on a well-known fake key.
const allowDevKeys = !!process.env.INNGEST_DEV || process.env.NODE_ENV !== "production";

export const inngest = new Inngest({
  // The app id Inngest knows every function and run by; renaming it starts a new app.
  id: "orchly-workflow-platform",
  name: "Orchly",
  eventKey: process.env.INNGEST_EVENT_KEY || (allowDevKeys ? "test-key" : undefined),
  signingKey: process.env.INNGEST_SIGNING_KEY || (allowDevKeys ? "test-signing-key" : undefined),
  // Failures that end a run go to PostHog Error Tracking; monitored cron runs ping Better Stack.
  middleware: [errorTrackingMiddleware, heartbeatMiddleware],
});
