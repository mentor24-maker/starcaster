/**
 * The browser half of the page-visit stamp (SC-964). Server half:
 * lib/formVisitStamp.js. The same behaviour is written out by hand in the
 * embed snippet (public/js/crm.js, buildEmbedCode).
 *
 * Nothing here may lose a visitor's message: with no stamp (the fetch failed
 * or never answered) the form is sent without one. The contact form's server
 * accepts that; the booking route refuses it ("Please reload the page"),
 * because a booking page always sends one.
 */

const STAMP_URL = "/api/crm/form-stamp";
/** A little over the server's 3-second floor, so a quick person is not refused. */
const SETTLE_MS = 3500;
/** Replace a stamp this old before sending; the server refuses one over 6 hours. */
const STALE_MS = 5 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

type Stamp = { value: string; receivedAt: number };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function fetchStamp(): Promise<Stamp | null> {
  const request = Promise.resolve()
    .then(() => fetch(STAMP_URL, { cache: "no-store" }))
    .then((response) => response.json())
    .then((body) => {
      const value = body?.data?.stamp ?? body?.stamp;
      return typeof value === "string" && value ? { value, receivedAt: Date.now() } : null;
    })
    .catch(() => null);
  return Promise.race([request, sleep(FETCH_TIMEOUT_MS).then(() => null)]);
}

export function createFormVisitStamp() {
  let pending: Promise<Stamp | null> | null = null;

  /** Call when the form appears on a live page. */
  const prime = () => {
    pending = fetchStamp();
  };

  /** The stamp to send now ("" for none), after any wait it needs. */
  const ready = async (): Promise<string> => {
    if (!pending) return "";
    let stamp = await pending;
    if (!stamp || Date.now() - stamp.receivedAt > STALE_MS) {
      prime();
      stamp = await pending;
    }
    if (!stamp) return "";
    const wait = SETTLE_MS - (Date.now() - stamp.receivedAt);
    if (wait > 0) await sleep(wait);
    return stamp.value;
  };

  /**
   * Send the form. If the server says the stamp had expired it saved nothing,
   * so fetch a new one and send once more. Throws if that is refused too, so
   * the form shows its error and keeps what was typed.
   */
  const send = async (post: (stamp: string) => Promise<{ response: Response; data: any }>) => {
    let result = await post(await ready());
    if (!result.data?.stampExpired) return result;
    prime();
    result = await post(await ready());
    if (result.data?.stampExpired) throw new Error("The form's page-visit stamp was refused twice.");
    return result;
  };

  return { prime, send };
}
