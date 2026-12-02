import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as httpRequest, type IncomingHttpHeaders, type OutgoingHttpHeaders } from "node:http";
import { createServer as createProxy, request as httpsRequest } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTestDatabase, startDynamicTestServer, stopTestServer, seedPerson } from "./runtime";

test("HTTPS-Proxy begrenzt Clients getrennt und pausiert Registrierungen", { timeout: 30_000 }, async t => {
  const folder = mkdtempSync(join(tmpdir(), "crew-proxy-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const keyPath = join(folder, "proxy.key");
  const certPath = join(folder, "proxy.crt");
  execFileSync(process.env.CREW_OPENSSL || "openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048",
    "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", keyPath, "-out", certPath], { stdio: "ignore", windowsHide: true });
  const cert = readFileSync(certPath);
  const database = await createTestDatabase();
  let upstream: Awaited<ReturnType<typeof startDynamicTestServer>> | undefined;
  let proxy: ReturnType<typeof createProxy> | undefined;
  t.after(async () => {
    try {
      await stopTestServer(upstream?.app);
      if (proxy?.listening) await new Promise<void>((resolve, reject) => proxy?.close(error => error ? reject(error) : resolve()));
    } finally { await database.close(); }
  });
  const password = "synthetic-proxy-password";
  await seedPerson(database.pool, "dispo@example.test", "Crew Dispo", password, "admin");
  await seedPerson(database.pool, "mira@example.test", "Mira", password);
  proxy = createProxy({ key: readFileSync(keyPath), cert }, (req, res) => {
    if (!upstream) { res.writeHead(503).end(); return; }
    const forward = httpRequest({ hostname: "127.0.0.1", port: upstream.port, path: req.url, method: req.method,
      headers: { ...req.headers, "x-forwarded-for": req.socket.remoteAddress } }, response => {
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(res);
    });
    forward.once("error", error => res.destroy(error));
    req.pipe(forward);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const address = proxy.address();
  assert.ok(address && typeof address !== "string");
  const origin = `https://127.0.0.1:${address.port}`;
  upstream = await startDynamicTestServer(database.url, { origin, registration: "paused", trustedProxy: "127.0.0.1" });

  const browser = (path: string, options: Partial<SendOptions> = {}) => send(httpsRequest, origin + path, { ca: cert, origin, ...options });
  const paused = await browser("/registrieren");
  assert.equal(paused.status, 200);
  assert.match(paused.html, /Selbstregistrierung ist derzeit pausiert/);
  assert.doesNotMatch(paused.html, /action="\/registrieren"/);
  const registration = await browser("/registrieren", { data: { email: "neu@example.test", password, name: "Neu" } });
  assert.equal(registration.status, 422);
  assert.equal((await database.pool.query("SELECT count(*)::int AS count FROM people")).rows[0].count, 2);

  const badOrigin = await browser("/anmelden", { origin: "https://fremd.example.test", data: { email: "dispo@example.test", password } });
  assert.equal(badOrigin.status, 422);
  const admin = await browser("/anmelden", { localAddress: "127.0.0.2", data: { email: "dispo@example.test", password } });
  assert.equal(admin.status, 303);
  assert.ok(admin.headers["set-cookie"]?.length);
  assert.match(admin.headers["set-cookie"][0], /; Secure/);
  assert.equal(admin.headers["strict-transport-security"], "max-age=31536000");
  const adminPortal = await browser("/dispo", { cookie: admin.headers["set-cookie"][0].split(";")[0] });
  assert.match(adminPortal.html, /Personal und Einsätze/);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    assert.equal((await browser("/anmelden", { localAddress: "127.0.0.2", data: {
      email: `offen-${attempt}@example.test`, password,
    } })).status, 422);
  }
  const rateLimited = await browser("/anmelden", { localAddress: "127.0.0.2", data: { email: "mira@example.test", password } });
  assert.match(rateLimited.html, /Zu viele Versuche/);
  const staff = await browser("/anmelden", { localAddress: "127.0.0.3", data: { email: "mira@example.test", password } });
  assert.equal(staff.status, 303);
  assert.ok(staff.headers["set-cookie"]?.length);
  assert.match(staff.headers["set-cookie"][0], /; Secure/);
  const staffPortal = await browser("/", { cookie: staff.headers["set-cookie"][0].split(";")[0] });
  assert.match(staffPortal.html, /Hallo, Mira/);

  const direct = await send(httpRequest, `http://127.0.0.1:${upstream.port}/anmelden`, {
    origin, localAddress: "127.0.0.4", data: { email: "mira@example.test", password },
    forwardedFor: "127.0.0.2",
  });
  assert.equal(direct.status, 303, "Die fremde Forwarding-Angabe darf den bereits begrenzten Client nicht auswählen.");
});

interface SendOptions {
  ca?: Buffer;
  origin: string;
  localAddress?: string;
  data?: Record<string, string>;
  forwardedFor?: string;
  cookie?: string;
}

function send(request: typeof httpsRequest | typeof httpRequest, url: string, { ca, origin, localAddress, data, forwardedFor, cookie }: SendOptions) {
  const body = data ? new URLSearchParams(data).toString() : "";
  const headers: OutgoingHttpHeaders = body ? { Origin: origin, "Content-Type": "application/x-www-form-urlencoded",
    "Content-Length": Buffer.byteLength(body) } : {};
  if (forwardedFor) headers["X-Forwarded-For"] = forwardedFor;
  if (cookie) headers.Cookie = cookie;
  return new Promise<{ html: string; headers: IncomingHttpHeaders; status: number | undefined }>((resolve, reject) => {
    const req = request(url, { ca, localAddress, method: body ? "POST" : "GET", headers }, res => {
      res.setEncoding("utf8");
      let html = "";
      res.on("data", chunk => { html += chunk; });
      res.once("end", () => resolve({ html, headers: res.headers, status: res.statusCode }));
      res.once("error", reject);
    });
    req.once("error", reject);
    req.end(body);
  });
}
