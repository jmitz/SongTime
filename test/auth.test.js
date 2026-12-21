const test = require("node:test");
const assert = require("node:assert/strict");
const { createAuth } = require("../lib/auth");

// Run a request through requireAdmin and report the status and any cookie it set.
function call(auth, headers, method = "GET") {
  const result = { status: 200, cookie: null, nextCalled: false };
  const res = {
    set() { return res; },
    status(code) { result.status = code; return res; },
    send() { return res; },
    json() { return res; },
    cookie(name, value) { result.cookie = `${name}=${value}`; return res; },
  };
  auth.requireAdmin({ method, headers, socket: {} }, res, () => { result.nextCalled = true; });
  return result;
}

const basic = (password) => `Basic ${Buffer.from(`admin:${password}`).toString("base64")}`;

test("an administrator session survives a server restart", () => {
  const before = createAuth("pw-123456");
  const { cookie } = call(before, { authorization: basic("pw-123456") });
  assert.ok(cookie, "signing in with the password sets a session cookie");

  const afterRestart = createAuth("pw-123456");
  const request = { cookie, origin: "http://songtime.local:3000", host: "songtime.local:3000" };
  const result = call(afterRestart, request, "PATCH");
  assert.equal(result.status, 200);
  assert.ok(result.nextCalled);
});

test("changing the password ends existing sessions", () => {
  const { cookie } = call(createAuth("old-password"), { authorization: basic("old-password") });
  const result = call(createAuth("new-password"), { cookie, origin: "http://h:3000", host: "h:3000" }, "PATCH");
  assert.equal(result.status, 401);
  assert.equal(result.nextCalled, false);
});
