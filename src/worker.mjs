import { parentPort, workerData } from "node:worker_threads";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/sdk/types.js";
// The pinned engine's own MCP server: tools, input and output contracts, resources and instructions (remote profile).
// This file adds only the transport hardening below.
import { createServer } from "../.upstream/source/packages/mcp/src/server.ts";
import { limits } from "./limits.mjs";

const fixedErrors = {
  malformed: [400, -32700, "Invalid JSON."],
  invalid: [400, -32600, "Invalid request."],
  unsupported: [400, -32000, "Unsupported protocol version."],
  method: [200, -32601, "Method not found."],
  internal: [500, -32603, "Internal error."],
  oversized: [502, -32000, "Response exceeds the service limit."],
};

const methods = new Set([
  "initialize", "notifications/initialized", "notifications/cancelled", "ping",
  "tools/list", "tools/call", "resources/list", "resources/templates/list", "resources/read",
]);
const forbidden = new Set(["__proto__", "constructor", "prototype"]);

function fixed(kind, id = null) {
  const [status, code, message] = fixedErrors[kind];
  return { status, type: "application/json", body: JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) };
}

function permittedStructure(root) {
  const stack = [[root, 0]];
  let visited = 0;
  while (stack.length) {
    const [value, depth] = stack.pop();
    if (++visited > limits.nodes || depth > limits.depth) return false;
    if (value === null || typeof value !== "object") continue;
    const keys = Object.keys(value);
    if (keys.length > limits.nodes - visited - stack.length) return false;
    for (const key of keys) {
      if (forbidden.has(key)) return false;
      stack.push([value[key], depth + 1]);
    }
  }
  return true;
}

async function dispatch() {
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(workerData.body));
  } catch {
    return fixed("malformed");
  }
  if (!parsed || typeof parsed !== "object" || parsed.jsonrpc !== "2.0" ||
      typeof parsed.method !== "string" || parsed.method.length > 96 || !permittedStructure(parsed)) {
    return fixed("invalid");
  }

  const id = parsed.id;
  if (id !== undefined && !(Number.isSafeInteger(id) || (typeof id === "string" && id.length <= 128))) {
    return fixed("invalid");
  }
  if (workerData.headers["mcp-protocol-version"] !== undefined &&
      !SUPPORTED_PROTOCOL_VERSIONS.includes(workerData.headers["mcp-protocol-version"])) {
    return fixed("unsupported", id);
  }
  if (!methods.has(parsed.method)) return id === undefined ? { status: 202, body: null } : fixed("method", id);

  const server = createServer({ deployment: "remote" });
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  try {
    await server.connect(transport);
    const request = new Request("https://walletwall.invalid/mcp", { method: "POST", headers: workerData.headers });
    const reply = await transport.handleRequest(request, { parsedBody: parsed });
    if (reply.status === 202) return { status: 202, body: null };
    const type = reply.headers.get("content-type");
    if (!type?.startsWith("application/json")) return fixed("internal", id);
    const body = await reply.text();
    if (Buffer.byteLength(body) > limits.responseBytes) return fixed("oversized", id);

    const decoded = JSON.parse(body);
    if (decoded.error) {
      // The SDK may put caller-derived validation details in protocol errors.
      const message = {
        [-32600]: "Invalid request.", [-32601]: "Method not found.", [-32602]: "Invalid parameters.",
        [-32603]: "Internal error.", [-32700]: "Invalid JSON.", [-32000]: "Request rejected.",
        [-32002]: "Resource not found.",
      }[decoded.error.code] ?? "Request rejected.";
      const code = Number.isSafeInteger(decoded.error.code) ? decoded.error.code : -32603;
      return { status: reply.status, type, body: JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }) };
    }
    return { status: reply.status, type, body };
  } finally {
    await server.close();
  }
}

try {
  parentPort.postMessage(await dispatch());
} catch {
  parentPort.postMessage(fixed("internal"));
}
