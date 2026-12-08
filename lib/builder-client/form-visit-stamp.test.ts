import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFormVisitStamp } from "./form-visit-stamp";

const HOUR = 60 * 60 * 1000;
let issued = 0;

beforeEach(() => {
  vi.useFakeTimers();
  issued = 0;
  vi.stubGlobal("fetch", vi.fn(async () => {
    issued += 1;
    return { json: async () => ({ data: { stamp: `s${issued}` } }) };
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function poster(replies: object[] = []) {
  const stamps: string[] = [];
  return {
    stamps,
    post: async (stamp: string) => {
      stamps.push(stamp);
      return { response: { ok: true } as Response, data: replies.shift() ?? {} };
    }
  };
}

describe("page-visit stamp in the form (SC-964)", () => {
  it("holds a quick send until the stamp is old enough", async () => {
    const stamp = createFormVisitStamp();
    stamp.prime();
    const sent = poster();
    const done = stamp.send(sent.post);
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent.stamps).toEqual([]);
    await vi.advanceTimersByTimeAsync(600);
    await done;
    expect(sent.stamps).toEqual(["s1"]);
  });

  it("replaces a stamp that is over five hours old before sending", async () => {
    const stamp = createFormVisitStamp();
    stamp.prime();
    await vi.advanceTimersByTimeAsync(5 * HOUR + 1000);
    const sent = poster();
    const done = stamp.send(sent.post);
    await vi.advanceTimersByTimeAsync(4000);
    await done;
    expect(sent.stamps).toEqual(["s2"]);
  });

  it("fetches a new stamp and resends once when the server says expired", async () => {
    const stamp = createFormVisitStamp();
    stamp.prime();
    await vi.advanceTimersByTimeAsync(10_000);
    const sent = poster([{ stampExpired: true }]);
    const done = stamp.send(sent.post);
    await vi.advanceTimersByTimeAsync(4000);
    await done;
    expect(sent.stamps).toEqual(["s1", "s2"]);
  });

  it("fails, rather than thanking the visitor, if the resend is refused too", async () => {
    const stamp = createFormVisitStamp();
    stamp.prime();
    await vi.advanceTimersByTimeAsync(10_000);
    const sent = poster([{ stampExpired: true }, { stampExpired: true }]);
    const done = expect(stamp.send(sent.post)).rejects.toThrow("refused twice");
    await vi.advanceTimersByTimeAsync(4000);
    await done;
    expect(sent.stamps).toHaveLength(2);
  });

  it("sends without a stamp when none can be had, or none was asked for", async () => {
    const unprimed = poster();
    await createFormVisitStamp().send(unprimed.post);
    expect(unprimed.stamps).toEqual([""]);

    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const stamp = createFormVisitStamp();
    stamp.prime();
    const sent = poster();
    const done = stamp.send(sent.post);
    await vi.advanceTimersByTimeAsync(11_000);
    await done;
    expect(sent.stamps).toEqual([""]);
  });
});
