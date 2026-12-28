import { MAY_HAVE_BEEN_RECEIVED } from "./shared/wallet-ops/pqSentences";

type Leaving = {
  readonly view: { readonly stage: string; readonly busy: boolean; readonly error: string; readonly unknown: boolean };
  subscribe(listener: () => void): () => void;
};

/** Called when a page is left: a transaction still on the way may be refused later, when it has no page to be shown on. */
export function tellLateResult(session: Leaving, tell: ((sentence: string) => void) | undefined): void {
  if (!tell || session.view.stage !== "review" || !session.view.busy) return;
  const stop = session.subscribe(() => {
    const { stage, error, unknown } = session.view;
    if (stage === "sent") stop();
    else if (error) { stop(); tell(unknown ? MAY_HAVE_BEEN_RECEIVED : `Not sent. ${error}`); }
  });
}
