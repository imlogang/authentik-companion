import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { coalesce } from "../src/lib/coalesce.js";

// A run whose completion the test controls.
function controlledRun() {
  const calls = [];
  const run = (opts) =>
    new Promise((resolve, reject) => {
      calls.push({ opts, resolve, reject });
    });
  return { run, calls };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const forced = (opts) => Boolean(opts.force);

describe("coalesce", () => {
  test("concurrent calls share one run", async () => {
    const { run, calls } = controlledRun();
    const call = coalesce(run, forced);
    const a = call();
    const b = call();
    await tick();
    assert.equal(calls.length, 1);
    calls[0].resolve("done");
    assert.equal(await a, "done");
    assert.equal(await b, "done");
  });

  test("a call after the run finished starts a new one", async () => {
    const { run, calls } = controlledRun();
    const call = coalesce(run, forced);
    const first = call();
    await tick();
    calls[0].resolve(1);
    await first;
    const second = call();
    await tick();
    assert.equal(calls.length, 2);
    calls[1].resolve(2);
    assert.equal(await second, 2);
  });

  test("a forced call during a run gets its own run afterwards", async () => {
    const { run, calls } = controlledRun();
    const call = coalesce(run, forced);
    const first = call();
    const fresh = call({ force: true });
    await tick();
    assert.equal(calls.length, 1, "the follow-up waits for the current run");

    calls[0].resolve("stale");
    assert.equal(await first, "stale");
    await tick();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].opts, { force: true });
    calls[1].resolve("fresh");
    assert.equal(await fresh, "fresh");
  });

  test("several forced calls during a run share one follow-up", async () => {
    const { run, calls } = controlledRun();
    const call = coalesce(run, forced);
    call();
    const x = call({ force: true });
    const y = call({ force: true });
    // A plain call made while a follow-up is queued gets the fresher result.
    const z = call();
    await tick();
    calls[0].resolve("stale");
    await tick();
    assert.equal(calls.length, 2);
    calls[1].resolve("fresh");
    assert.deepEqual(await Promise.all([x, y, z]), ["fresh", "fresh", "fresh"]);
  });

  test("the follow-up still runs when the current run fails", async () => {
    const { run, calls } = controlledRun();
    const call = coalesce(run, forced);
    const first = call();
    const fresh = call({ force: true });
    await tick();
    calls[0].reject(new Error("boom"));
    await assert.rejects(first, /boom/);
    await tick();
    calls[1].resolve("fresh");
    assert.equal(await fresh, "fresh");
  });

  test("a throwing run rejects instead of throwing synchronously", async () => {
    const call = coalesce(() => {
      throw new Error("sync");
    });
    await assert.rejects(call(), /sync/);
    // ...and doesn't leave the coalescer stuck.
    await assert.rejects(call(), /sync/);
  });
});
